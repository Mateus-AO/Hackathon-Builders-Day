import math, time, json
from pathlib import Path
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from scipy.optimize import minimize

torch.backends.cuda.matmul.allow_tf32 = True
torch.backends.cudnn.allow_tf32 = True
DEVICE = torch.device("cuda")
DTYPE = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16

DATA_DIR = Path("/root/v3_data")
OUT_DIR = Path("/root/v3_out")
OUT_DIR.mkdir(parents=True, exist_ok=True)

BASE = 37
DROP_COLS = {4, 5, 6, 7, 8, 9}  # lat, lon, lat_ponto, lon_ponto, minuto, traçado
COLS = [i for i in range(72) if i not in DROP_COLS]  # 66 numeric features

def set_seed(seed=42):
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)

def acc120(pred, y):
    return float(np.mean(np.abs(np.rint(pred) - y) <= 120.0))

def voltar_log(base, res, peso=1.0):
    return np.clip((base + 30.0) * np.exp(peso * res) - 30.0, 0.0, 3600.0)

def calibrar_horizontes(p, y):
    faixas = []
    for lo, hi in ((0, 300), (300, 600), (600, 1e9)):
        m = (p >= lo) & (p < hi)
        melhor = (int(np.sum(np.abs(np.rint(p[m]) - y[m]) <= 120)), 1.0, 0.0)
        for fator in np.arange(0.92, 1.081, 0.01):
            for soma in range(-45, 46, 5):
                n = int(np.sum(np.abs(np.rint(p[m] * fator + soma) - y[m]) <= 120))
                if n > melhor[0]:
                    melhor = (n, float(fator), float(soma))
        faixas.append((float(lo), float(hi), melhor[1], melhor[2]))
    return faixas

def aplicar_calibracao(p, faixas):
    q = p.copy()
    for lo, hi, fator, soma in faixas:
        m = (p >= lo) & (p < hi)
        q[m] = p[m] * fator + soma
    return np.clip(q, 0.0, 3600.0)

class Preprocessor:
    """Fit ONLY on train fold: median imputation + signed log1p + RobustScaler + SmoothClip + missingness flags."""
    def fit(self, X):
        sub = X[:, COLS].astype(np.float64)
        self.has_nan = np.isnan(sub).mean(axis=0) > 0.001
        self.med = np.nanmedian(sub, axis=0)
        self.med = np.where(np.isfinite(self.med), self.med, 0.0)
        imp = np.where(np.isfinite(sub), sub, self.med)
        # Signed log1p compresses heavy tails (distances, delays, ratios) cleanly
        t = np.sign(imp) * np.log1p(np.abs(imp))
        self.center = np.median(t, axis=0)
        q75 = np.percentile(t, 75, axis=0)
        q25 = np.percentile(t, 25, axis=0)
        iqr = q75 - q25
        std = np.std(t, axis=0)
        self.scale = np.where(iqr > 1e-6, iqr, np.where(std > 1e-6, std, 1.0))
        return self

    def transform(self, X):
        sub = X[:, COLS].astype(np.float64)
        nan_mask = (~np.isfinite(sub[:, self.has_nan])).astype(np.float32)
        imp = np.where(np.isfinite(sub), sub, self.med)
        t = np.sign(imp) * np.log1p(np.abs(imp))
        z = (t - self.center) / self.scale
        z = z / np.sqrt(1.0 + (z / 4.0) ** 2)  # SmoothClip [-4, 4]
        return np.concatenate([z.astype(np.float32), nan_mask], axis=1)

# ---------- Architectures ----------
class LinearNTP(nn.Module):
    def __init__(self, d_in, d_out):
        super().__init__()
        self.weight = nn.Parameter(torch.randn(d_out, d_in))
        self.bias = nn.Parameter(torch.zeros(d_out))
        self.scale = 1.0 / math.sqrt(d_in)

    def forward(self, x):
        return F.linear(x, self.weight * self.scale, self.bias)

class V3_RealMLP_PBLD(nn.Module):
    def __init__(self, d_in):
        super().__init__()
        self.feat_scale = nn.Parameter(torch.ones(d_in))
        self.omega = nn.Parameter(torch.randn(d_in, 6) * 0.35)
        self.phase = nn.Parameter(torch.rand(d_in, 6) * 2 * math.pi)
        self.pb_proj = nn.Linear(d_in * 7, 256)
        self.net = nn.Sequential(
            nn.LayerNorm(256), nn.Mish(), nn.Dropout(0.20),
            LinearNTP(256, 256), nn.Mish(), nn.Dropout(0.20),
            LinearNTP(256, 256), nn.Mish(), nn.Dropout(0.15),
            LinearNTP(256, 1)
        )
        self.wide = nn.Linear(d_in, 1)

    def forward(self, x):
        xs = x * self.feat_scale
        p = torch.cos(2.0 * math.pi * xs.unsqueeze(-1) * self.omega.unsqueeze(0) + self.phase.unsqueeze(0)).flatten(1)
        h = self.pb_proj(torch.cat([xs, p], dim=-1))
        return (self.net(h) + self.wide(xs)).squeeze(-1)

class CrossMixLayer(nn.Module):
    def __init__(self, d, n_experts=4, rank=32):
        super().__init__()
        self.V = nn.Parameter(torch.randn(n_experts, d, rank) * (1.0 / math.sqrt(d)))
        self.U = nn.Parameter(torch.randn(n_experts, rank, d) * (1.0 / math.sqrt(rank)))
        self.b = nn.Parameter(torch.zeros(n_experts, d))
        self.gate = nn.Linear(d, n_experts)

    def forward(self, x0, xl):
        g = F.softmax(self.gate(xl), dim=-1)
        v = torch.tanh(torch.einsum("bd,edr->ber", xl, self.V))
        u = torch.einsum("ber,erd->bed", v, self.U) + self.b.unsqueeze(0)
        return x0 * torch.einsum("be,bed->bd", g, u) + xl

class V3_DCN_Mix(nn.Module):
    def __init__(self, d_in):
        super().__init__()
        self.in_proj = nn.Sequential(nn.Linear(d_in, 192), nn.LayerNorm(192))
        self.cross = nn.ModuleList([CrossMixLayer(192, n_experts=4, rank=32) for _ in range(3)])
        self.deep_in = nn.Linear(192, 384)
        self.deep = nn.ModuleList([
            nn.Sequential(nn.LayerNorm(384), nn.Linear(384, 384), nn.SiLU(), nn.Dropout(0.20), nn.Linear(384, 384), nn.Dropout(0.20))
            for _ in range(3)
        ])
        self.head = nn.Linear(192 + 384, 1)

    def forward(self, x):
        x0 = self.in_proj(x)
        xc = x0
        for cl in self.cross:
            xc = cl(x0, xc)
        xd = self.deep_in(x0)
        for dl in self.deep:
            xd = xd + dl(xd)
        return self.head(torch.cat([xc, xd], dim=-1)).squeeze(-1)

class BatchEnsembleLinear(nn.Module):
    def __init__(self, d_in, d_out, k=16, rademacher=False):
        super().__init__()
        self.weight = nn.Parameter(torch.empty(d_out, d_in))
        nn.init.kaiming_uniform_(self.weight, a=math.sqrt(5))
        if rademacher:
            self.r = nn.Parameter(torch.randint(0, 2, (k, d_in), dtype=torch.float32) * 2 - 1)
        else:
            self.r = nn.Parameter(torch.ones(k, d_in) + 0.05 * torch.randn(k, d_in))
        self.s = nn.Parameter(torch.ones(k, d_out) + 0.05 * torch.randn(k, d_out))
        self.b = nn.Parameter(torch.zeros(k, d_out))

    def forward(self, x):
        return F.linear(x * self.r.unsqueeze(0), self.weight) * self.s.unsqueeze(0) + self.b.unsqueeze(0)

class V3_TabM(nn.Module):
    def __init__(self, d_in, k=16):
        super().__init__()
        self.k = k
        self.b1 = BatchEnsembleLinear(d_in, 384, k=k, rademacher=True)
        self.n1 = nn.LayerNorm(384)
        self.b2 = BatchEnsembleLinear(384, 384, k=k)
        self.n2 = nn.LayerNorm(384)
        self.b3 = BatchEnsembleLinear(384, 384, k=k)
        self.n3 = nn.LayerNorm(384)
        self.drop = nn.Dropout(0.15)
        self.hw = nn.Parameter(torch.randn(k, 384) * (1.0 / math.sqrt(384)))
        self.hb = nn.Parameter(torch.zeros(k))

    def forward_all(self, x):
        x = x.unsqueeze(1).expand(-1, self.k, -1)
        h = self.drop(F.silu(self.n1(self.b1(x))))
        h = h + self.drop(F.silu(self.n2(self.b2(h))))
        h = h + self.drop(F.silu(self.n3(self.b3(h))))
        return torch.einsum("bkd,kd->bk", h, self.hw) + self.hb.unsqueeze(0)

    def forward(self, x):
        return self.forward_all(x).mean(dim=1)

class V3_SwiGLU_ResNet(nn.Module):
    def __init__(self, d_in, d=256, d_ff=384, n_blocks=4):
        super().__init__()
        self.wide = nn.Linear(d_in, 1)
        self.stem = nn.Sequential(nn.Linear(d_in, d), nn.LayerNorm(d))
        self.blocks = nn.ModuleList([
            nn.ModuleDict({
                "n": nn.LayerNorm(d), "wg": nn.Linear(d, d_ff, bias=False),
                "wu": nn.Linear(d, d_ff, bias=False), "wd": nn.Linear(d_ff, d, bias=False),
                "drop": nn.Dropout(0.20)
            }) for _ in range(n_blocks)
        ])
        self.head = nn.Sequential(nn.LayerNorm(d), nn.Linear(d, 1))

    def forward(self, x):
        h = self.stem(x)
        for b in self.blocks:
            u = b["n"](h)
            h = h + b["drop"](b["wd"](b["drop"](F.silu(b["wg"](u)) * b["wu"](u))))
        return (self.wide(x) + self.head(h)).squeeze(-1)

# ---------- Training Loop ----------
def fit_predict_nn(model_fn, X_tr, y_tr, X_val=None, y_val=None, X_infer_list=(), epochs=25, lr=1.5e-3, wd=1e-2, loss_mode="log_l1", seed=42):
    set_seed(seed)
    prep = Preprocessor().fit(X_tr)
    Xtr_t = torch.from_numpy(prep.transform(X_tr)).to(DEVICE)
    base_tr = torch.from_numpy(X_tr[:, BASE].astype(np.float32)).to(DEVICE)
    y_tr_t = torch.from_numpy(y_tr.astype(np.float32)).to(DEVICE)
    res_tr = torch.log((y_tr_t + 30.0) / (base_tr + 30.0))

    d_in = Xtr_t.shape[1]
    model = model_fn(d_in).to(DEVICE)
    no_wd = [p for n, p in model.named_parameters() if p.ndim == 1 or "bias" in n or "norm" in n or "feat_scale" in n]
    dec_p = [p for n, p in model.named_parameters() if not (p.ndim == 1 or "bias" in n or "norm" in n or "feat_scale" in n)]
    opt = torch.optim.AdamW([{"params": dec_p, "weight_decay": wd}, {"params": no_wd, "weight_decay": 0.0}], lr=lr, betas=(0.9, 0.95))

    bs = 2048
    N = len(y_tr)
    steps = (N + bs - 1) // bs
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=lr, epochs=epochs, steps_per_epoch=steps, pct_start=0.15)
    ema = torch.optim.swa_utils.AveragedModel(model, multi_avg_fn=torch.optim.swa_utils.get_ema_multi_avg_fn(0.995))

    if X_val is not None:
        Xval_t = torch.from_numpy(prep.transform(X_val)).to(DEVICE)
        base_val = X_val[:, BASE].astype(np.float64)

    best_acc, best_state = -1.0, None
    for ep in range(1, epochs + 1):
        model.train()
        perm = torch.randperm(N, device=DEVICE)
        for i in range(0, N, bs):
            idx = perm[i:i+bs]
            bx = Xtr_t[idx]
            bx = bx + torch.randn_like(bx) * 0.02
            br, bb, by = res_tr[idx], base_tr[idx], y_tr_t[idx]
            opt.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", dtype=DTYPE):
                if loss_mode == "tabm_l1":
                    pk = model.forward_all(bx)
                    loss = F.smooth_l1_loss(pk, br.unsqueeze(1).expand_as(pk), beta=0.04)
                elif loss_mode == "acc120":
                    pred_r = model(bx).float().clamp(-2.5, 2.5)
                    pred_s = ((bb + 30.0) * torch.exp(pred_r) - 30.0).clamp(0.0, 3600.0)
                    err_s = (pred_s - by).abs()
                    # Direct smooth surrogate for |pred_s - y| <= 120s + Huber stabilizer
                    surr = torch.sigmoid((err_s - 120.0) / 25.0).mean()
                    huber = F.smooth_l1_loss(pred_s / 120.0, by / 120.0, beta=0.5)
                    loss = 0.6 * surr + 0.4 * huber
                else:
                    pred_r = model(bx)
                    loss = F.smooth_l1_loss(pred_r, br, beta=0.04)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            sched.step()
            ema.update_parameters(model)

        if X_val is not None:
            ema.eval()
            with torch.no_grad(), torch.amp.autocast("cuda", dtype=DTYPE):
                pr = ema(Xval_t).float().cpu().numpy()
            a = acc120(voltar_log(base_val, pr, 1.0), y_val)
            if a > best_acc:
                best_acc = a
                best_state = {k: v.detach().cpu().clone() for k, v in ema.state_dict().items()}

    if best_state is not None:
        ema.load_state_dict(best_state)
    ema.eval()
    outs = []
    for Xi in X_infer_list:
        Xt = torch.from_numpy(prep.transform(Xi)).to(DEVICE)
        chunks = []
        with torch.no_grad(), torch.amp.autocast("cuda", dtype=DTYPE):
            for i in range(0, len(Xt), 16384):
                chunks.append(ema(Xt[i:i+16384]).float().cpu().numpy())
        outs.append(np.concatenate(chunks))
    return outs, best_acc

def fit_predict_lgb(X_tr, y_tr, X_infer_list=()):
    import lightgbm as lgb
    alvo = np.log((y_tr + 30.0) / (X_tr[:, BASE] + 30.0))
    cfg = dict(objective="regression_l1", learning_rate=0.03, num_leaves=31, min_data_in_leaf=1000,
               feature_fraction=0.8, bagging_fraction=0.8, bagging_freq=1, lambda_l2=5.0,
               verbosity=-1, seed=2026, deterministic=True, force_row_wise=True, num_threads=16)
    ds = lgb.Dataset(X_tr[:, COLS], alvo)
    m = lgb.train(cfg, ds, num_boost_round=600)
    return [m.predict(Xi[:, COLS], num_threads=16) for Xi in X_infer_list]

if __name__ == "__main__":
    t0 = time.time()
    pack = np.load("/root/v3_pack.npz")
    X07, y07 = pack["X07"], pack["y07"]
    X14, y14 = pack["X14"], pack["y14"]
    X_all = np.concatenate([X07, X14], axis=0)
    y_all = np.concatenate([y07, y14], axis=0)
    base_all = X_all[:, BASE].astype(np.float64)

    X21, y21 = pack["X21"], pack["y21"]
    X_pr = pack["Xpr"]
    X_ad = pack["Xad"]
    infer_sets = [X21, X_pr, X_ad]

    print(f"Loaded: 07={X07.shape}, 14={X14.shape}, 21={X21.shape}, prin={X_pr.shape}, adic={X_ad.shape}", flush=True)
    print(f"Heuristica v3 pura -> CV07/14 acc120={acc120(base_all, y_all)*100:.2f}% | Holdout21 acc120={acc120(X21[:, BASE], y21)*100:.2f}%", flush=True)

    specs = [
        ("V3_LightGBM_Ref", "lgb", None, {}),
        ("V3_RealMLP_PBLD", "nn", V3_RealMLP_PBLD, dict(epochs=28, lr=2e-3, wd=1e-2, loss_mode="log_l1")),
        ("V3_DCN_Mix", "nn", V3_DCN_Mix, dict(epochs=28, lr=1.5e-3, wd=1e-3, loss_mode="log_l1")),
        ("V3_TabM_k16", "nn", V3_TabM, dict(epochs=26, lr=2e-3, wd=5e-4, loss_mode="tabm_l1")),
        ("V3_SwiGLU_Acc120", "nn", V3_SwiGLU_ResNet, dict(epochs=28, lr=1.5e-3, wd=1e-2, loss_mode="acc120")),
        ("V3_DCN_Mix_Acc120", "nn", V3_DCN_Mix, dict(epochs=28, lr=1.5e-3, wd=1e-3, loss_mode="acc120")),
    ]

    oof_res = {}
    full_res = {}
    summary = []

    for name, kind, fn, kw in specs:
        ts = time.time()
        if kind == "lgb":
            r14 = fit_predict_lgb(X07, y07, [X14])[0]
            r07 = fit_predict_lgb(X14, y14, [X07])[0]
            preds_full = fit_predict_lgb(X_all, y_all, infer_sets)
        else:
            # 2-seed average per fold for extra stability on Blackwell!
            r14_s, r07_s, full_s = [], [], [[], [], []]
            for sd in (42, 1337):
                p14, _ = fit_predict_nn(fn, X07, y07, X14, y14, [X14], seed=sd, **kw)
                p07, _ = fit_predict_nn(fn, X14, y14, X07, y07, [X07], seed=sd, **kw)
                pf, _ = fit_predict_nn(fn, X_all, y_all, None, None, infer_sets, seed=sd, **kw)
                r14_s.append(p14[0]); r07_s.append(p07[0])
                for j in range(3): full_s[j].append(pf[j])
            r14 = np.mean(r14_s, axis=0)
            r07 = np.mean(r07_s, axis=0)
            preds_full = [np.mean(full_s[j], axis=0) for j in range(3)]

        oof = np.concatenate([r07, r14], axis=0)
        oof_res[name] = oof
        full_res[name] = preds_full

        # Tune peso + horizon calibration strictly on OOF 07<->14
        peso = max((0.5, 0.75, 0.85, 0.95, 1.0, 1.05, 1.15),
                   key=lambda w: acc120(voltar_log(base_all, oof, w), y_all))
        p_oof_raw = voltar_log(base_all, oof, peso)
        cal = calibrar_horizontes(p_oof_raw, y_all)
        p_oof_cal = aplicar_calibracao(p_oof_raw, cal)

        acc_oof_raw = acc120(p_oof_raw, y_all) * 100.0
        acc_oof_cal = acc120(p_oof_cal, y_all) * 100.0

        # Evaluate ONCE on 21/11 using strictly CV-selected peso & cal
        p21_raw = voltar_log(X21[:, BASE], preds_full[0], peso)
        p21_cal = aplicar_calibracao(p21_raw, cal)
        acc_21 = acc120(p21_cal, y21) * 100.0
        n_ok = int(np.sum(np.abs(np.rint(p21_cal) - y21) <= 120.0))

        dt = time.time() - ts
        print(f"[{name:20s}] {dt:5.1f}s | CV 07<->14 raw={acc_oof_raw:.2f}% cal={acc_oof_cal:.2f}% (w={peso}) | Holdout 21={acc_21:.2f}% ({n_ok}/{len(y21)})", flush=True)
        summary.append({
            "name": name, "time_s": round(dt, 1), "peso_cv": peso, "cal_cv": cal,
            "cv_acc120_raw": round(acc_oof_raw, 3), "cv_acc120_cal": round(acc_oof_cal, 3),
            "holdout21_acc120": round(acc_21, 3), "holdout21_hits": n_ok, "holdout21_total": len(y21),
        })

    # ---------- Ensemble Selection STRICTLY on CV 07<->14 ----------
    nn_names = [s[0] for s in specs if s[1] == "nn"]
    all_names = [s[0] for s in specs]

    def build_ensemble(ens_name, model_names):
        M_oof = np.column_stack([oof_res[m] for m in model_names])
        # Grid/Dirichlet random search + Powell on OOF acc120 (non-smooth metric -> random Dirichlet + refinement)
        rng = np.random.default_rng(2026)
        best_w = np.ones(len(model_names)) / len(model_names)
        best_a = acc120(voltar_log(base_all, M_oof @ best_w, 1.0), y_all)
        for _ in range(400):
            w = rng.dirichlet(np.ones(len(model_names)))
            a = acc120(voltar_log(base_all, M_oof @ w, 1.0), y_all)
            if a > best_a:
                best_a, best_w = a, w
        # Also test simple average & pure best single
        oof_blend = M_oof @ best_w
        peso = max((0.75, 0.85, 0.95, 1.0, 1.05), key=lambda w: acc120(voltar_log(base_all, oof_blend, w), y_all))
        p_oof_raw = voltar_log(base_all, oof_blend, peso)
        cal = calibrar_horizontes(p_oof_raw, y_all)
        acc_oof_cal = acc120(aplicar_calibracao(p_oof_raw, cal), y_all) * 100.0

        # Apply to 21/11, principal, adicional
        outs_sec = []
        for idx, Xi in enumerate(infer_sets):
            M_inf = np.column_stack([full_res[m][idx] for m in model_names])
            p_raw = voltar_log(Xi[:, BASE], M_inf @ best_w, peso)
            outs_sec.append(aplicar_calibracao(p_raw, cal))

        acc_21 = acc120(outs_sec[0], y21) * 100.0
        n_ok = int(np.sum(np.abs(np.rint(outs_sec[0]) - y21) <= 120.0))
        # Breakdown by horizon (<=5m, 5-10m, >10m based on y21)
        m5 = y21 <= 300
        m10 = (y21 > 300) & (y21 <= 600)
        m15 = y21 > 600
        print(f"\n>>> ENSEMBLE {ens_name}: CV cal={acc_oof_cal:.2f}% | Holdout 21={acc_21:.2f}% ({n_ok}/{len(y21)}) | <=5m:{acc120(outs_sec[0][m5], y21[m5])*100:.1f}% 5-10m:{acc120(outs_sec[0][m10], y21[m10])*100:.1f}% >10m:{acc120(outs_sec[0][m15], y21[m15])*100:.1f}%", flush=True)
        print("    Weights:", {m: round(float(w), 4) for m, w in zip(model_names, best_w)}, flush=True)
        return {
            "name": ens_name,
            "weights": {m: round(float(w), 4) for m, w in zip(model_names, best_w)},
            "peso_cv": peso, "cal_cv": cal,
            "cv_acc120_cal": round(acc_oof_cal, 3),
            "holdout21_acc120": round(acc_21, 3), "holdout21_hits": n_ok, "holdout21_total": len(y21),
            "acc_le5m": round(acc120(outs_sec[0][m5], y21[m5]) * 100.0, 2),
            "acc_5_10m": round(acc120(outs_sec[0][m10], y21[m10]) * 100.0, 2),
            "acc_gt10m": round(acc120(outs_sec[0][m15], y21[m15]) * 100.0, 2),
        }, outs_sec

    ens_nn_res, ens_nn_preds = build_ensemble("ENS_Pure_NN_5Models", nn_names)
    ens_all_res, ens_all_preds = build_ensemble("ENS_Hybrid_NN_plus_LGBM", all_names)
    summary.extend([ens_nn_res, ens_all_res])

    # Save predictions for the CV-winning ensemble (and also pure NN ensemble)
    best_ens = ens_all_preds if ens_all_res["cv_acc120_cal"] >= ens_nn_res["cv_acc120_cal"] else ens_nn_preds
    np.save(OUT_DIR / "pred_treino-21-1410.npy", best_ens[0].astype(np.float32))
    np.save(OUT_DIR / "pred_caso-principal.npy", best_ens[1].astype(np.float32))
    np.save(OUT_DIR / "pred_caso-adicional.npy", best_ens[2].astype(np.float32))
    np.save(OUT_DIR / "pred_pure_nn_treino-21-1410.npy", ens_nn_preds[0].astype(np.float32))
    np.save(OUT_DIR / "pred_pure_nn_caso-principal.npy", ens_nn_preds[1].astype(np.float32))
    np.save(OUT_DIR / "pred_pure_nn_caso-adicional.npy", ens_nn_preds[2].astype(np.float32))

    (OUT_DIR / "v3_battle_results.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"\nALL V3 BATTLE DONE in {time.time()-t0:.1f}s!", flush=True)
