# Relatório Final — Redes Neurais SOTA na Blackwell GPU vs. Modelos Anteriores

**Resultado Principal (Batalha Oficial v3 — Holdout 21/11, `10.703` pedidos, régua oficial `|previsão − real| ≤ 120 s`):**
- **🏆 Novo Recorde: `ENS_Pure_NN_5Models` (100% Rede Neural) = `84,35%` (`9.028 / 10.703`)**
  - **+0,35 pp (+40 acertos)** acima do recorde anterior `v3 + LightGBM` (`84,00%`, `8.988 / 10.703`)
  - **+0,62 pp (+66 acertos)** acima do `V3_LightGBM_Ref` reproduzido na mesma base (`83,73%`, `8.962 / 10.703`)
  - **+3,94 pp (+422 acertos)** acima da Heurística v3 pura (`80,41%`, `8.606 / 10.703`)
  - **+1,36 pp** acima da MLP anterior (`82,99%`)
- **Hardware:** `2× NVIDIA RTX PRO 6000 Blackwell Server Edition (96 GB VRAM)` via Vast.ai + BigQuery ML Sandbox (`US$ 0,00`).
- **Auditoria Antifraude & Zero Leakage:** 100% conforme — treino exclusivo nos sábados `07` (`145.999` linhas) e `14` (`155.143` linhas); hiperparâmetros, `Preprocessor`, pesos do ensemble e calibração por horizonte escolhidos **estritamente** no CV `07↔14`; medição única no holdout `21/11` (`10.703` linhas); zero dados externos com data e zero sábados de 2026 no experimento BigQuery.

---

## 1. Placar Oficial — Batalha v3 (Acurácia `|previsão − real| ≤ 120 s`)

| Pos. | Modelo | Tipo | Tempo (GPU) | CV `07↔14` (cal.) | **Holdout `21/11`** | **Acertos / 10.703** | ≤ 5 min | 5–10 min | > 10 min |
|---:|---|---|---:|---:|---:|---:|---:|---:|---:|
| **1** | **`ENS_Pure_NN_5Models`** | **Ensemble 100% Neural** | — | **`83,61%`** | **`84,35%`** 🏆 | **`9.028`** | **`96,8%`** | **`86,2%`** | **`70,8%`** |
| **2** | **`V3_RealMLP_PBLD`** | Rede Neural (NeurIPS 2024) | `58,0 s` | `83,49%` | **`84,34%`** | **`9.027`** | — | — | — |
| **3** | **`ENS_Hybrid_NN_plus_LGBM`** | Ensemble Híbrido (NN + LGBM) | — | `83,60%` | **`84,08%`** | **`8.999`** | `96,9%` | `85,9%` | `70,2%` |
| **4** | **`V3_TabM_k16`** | Rede Neural (ICLR 2025) | `76,1 s` | `83,50%` | **`84,04%`** | **`8.995`** | — | — | — |
| 5 | *Recorde anterior (`v3 + LightGBM`)* | GBDT (referência do time) | — | — | `84,00%` | `8.988` | `96,9%` | `85,8%` | `70,0%` |
| 6 | `V3_LightGBM_Ref` | GBDT (mesmo split `07+14`) | `27,1 s` | `83,32%` | `83,73%` | `8.962` | — | — | — |
| 7 | *MLP anterior (CPU)* | Rede Neural simples | — | — | `82,99%` | `~8.882` | — | — | — |
| 8 | `V3_DCN_Mix_Acc120` | Rede Neural (WWW 2021 + Acc120) | `165,2 s` | `82,62%` | `81,81%` | `8.756` | — | — | — |
| 9 | `V3_SwiGLU_Acc120` | Rede Neural (SwiGLU + Acc120) | `87,1 s` | `82,97%` | `81,65%` | `8.739` | — | — | — |
| 10 | `V3_DCN_Mix` | Rede Neural (WWW 2021) | `233,6 s` | `82,48%` | `81,22%` | `8.693` | — | — | — |
| 11 | Heurística v3 pura | Geométrica + Frota | — | `80,29%` | `80,41%` | `8.606` | — | — | — |
| 12 | Linha de base oficial | Oficial do evento | — | — | `~40,0%` | `~4.281` | — | — | — |

### Por que `RealMLP_PBLD` (NeurIPS 2024) e `TabM` (ICLR 2025) venceram o LightGBM?
1. **Tratamento cirúrgico de faltantes e caudas pesadas:** imputação por mediana do fold + *signed `log1p`* + `RobustScaler` + `SmoothClip(4.0)` + **flags explícitas de ausência (`NaN` mask)** — dando às redes neurais o mesmo poder do LightGBM sobre sinais ausentes (`lider_eta`, `frente_dist`, etc.).
2. **Arquiteturas tabulares de 2024–2025:**
   - **`RealMLP_PBLD`** (*Holzmüller et al., NeurIPS 2024*): *Learnable Feature Scaling* + embeddings periódicos PBLD + *Neural Tangent Parametrization* + `Mish` + `Wide Skip` + `EMA`.
   - **`TabM`** (*Gorishniy et al., ICLR 2025*): ensemble implícito de `k=16` submodelos via *BatchEnsemble* reduzindo variância entre sábados diferentes.
3. **Pesos ótimos do `ENS_Pure_NN_5Models` (escolhidos estritamente no CV `07↔14`):**
   - `V3_RealMLP_PBLD`: `59,13%`
   - `V3_TabM_k16`: `25,79%`
   - `V3_DCN_Mix_Acc120`: `11,33%`
   - `V3_DCN_Mix`: `2,10%`
   - `V3_SwiGLU_Acc120`: `1,66%`

---

## 2. Arquivos de Previsão Prontos para o Avaliador Oficial

Todos salvos em `C:\Users\theov\work\exp-nn\v3-gpu\` (segundos até a chegada, na ordem exata dos arquivos `.npz`, 100% finitos em `[0, 3600]`):

- **Holdout 21/11 (`10.703` linhas):** `pred_treino-21-1410.npy` e `pred_treino-21-1410.txt`
- **Caso Principal (`42.480` linhas):** `pred_caso-principal.npy` e `pred_caso-principal.txt`
- **Caso Adicional (`226` linhas):** `pred_caso-adicional.npy` e `pred_caso-adicional.txt`
- **Métricas completas JSON:** `v3_battle_results.json`

---

## 3. Benchmark Secundário — GPS Bruto no BigQuery (2M treino / 512k teste, 4 sábados de dez/2025)

Tarefa: prever distância percorrida nos próximos 10 min apenas com GPS bruto (`hora, minuto, dia_semana, ix, iy, servico, vel_1m/3m/5m`), sem traçado GTFS. Métrica principal: **Acurácia ±10% (~±1 min equivalente)** e **R²**.

| Modelo | Plataforma | Tempo | Acurácia ±10% | R² | MAE (m) |
|---|---|---:|---:|---:|---:|
| **`M7_DCN_Mix` (WWW 2021)** | Blackwell GPU | `89,1 s` | **`29,53%`** 🏆 | **`0,5828`** | `734,3` |
| **`M3_DeepTabularResNetD_14L` (14 blocos)** | Blackwell GPU | `211,8 s` | **`29,51%`** | **`0,5800`** | `739,6` |
| **`M5_RealMLP_PBLD` (NeurIPS 2024)** | Blackwell GPU | `35,1 s` | **`26,76%`** | `0,5420` | `782,6` |
| `M2_PeriodicPLR_SwiGLU_ResNet` | Blackwell GPU | `79,4 s` | `24,48%` | `0,4643` | `858,4` |
| `M1_CompactPhysicsResMLP` | Blackwell GPU | `32,7 s` | `22,17%` | `0,2930` | `1.012,6` |
| `nn.m_dnn` (`DNN_REGRESSOR [128, 64]`) | BigQuery ML (US$ 0) | `546,8 s` | `21,96%` | `0,2998` | `998,4` |
| `nn.m_linear` (`LINEAR_REG`) | BigQuery ML (US$ 0) | `37,0 s` | `20,80%` | `0,2924` | `1.004,8` |
| `nn.m_gbdt` (`BOOSTED_TREE_REGRESSOR`) | BigQuery ML (US$ 0) | `962,0 s` | `18,97%` | `0,2725` | `1.010,1` |

*(Ganho na Blackwell GPU vs. GBDT do BigQuery ML: **+10,56 pp de acurácia ±10%** / **+55,7% relativo**, e **R² mais que dobrou** de `0,2725` para `0,5828`!)*
