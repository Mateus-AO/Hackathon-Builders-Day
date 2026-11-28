#!/usr/bin/env python3
"""Valida os artefatos de entrega da Trilha 1 (Builders Day Rio)."""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import statistics
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_MOBILIDADE_DIR = r"C:\Users\theov\work\builders-day-rio-data\mobilidade"
KEY_COLS = ("feita_em", "id_veiculo", "stop_id")


def parse_timestamp(value: str) -> datetime | None:
    text = (value or "").strip()
    if not text:
        return None
    try:
        iso = text[:-1] + "+00:00" if text.endswith(("Z", "z")) else text
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            return None
        return dt.astimezone(timezone.utc)
    except ValueError:
        pass
    try:
        epoch = float(text)
        if not math.isfinite(epoch):
            return None
        return datetime.fromtimestamp(epoch, tz=timezone.utc)
    except (ValueError, OverflowError, OSError):
        return None


def read_header(path: Path) -> list[str]:
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f)
        return next(reader, [])


def read_csv_rows(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        header = list(reader.fieldnames or [])
        rows = list(reader)
    return header, rows


def check_previsoes(
    label: str,
    pred_path: Path,
    req_path: Path,
    expected_cols: list[str],
    expected_count: int,
) -> bool:
    errors: list[str] = []

    if not pred_path.is_file():
        print(f"FALHOU | {label}: arquivo nao encontrado ({pred_path})")
        return False
    if not req_path.is_file():
        print(f"FALHOU | {label}: arquivo de pedidos nao encontrado ({req_path})")
        return False

    pred_header, pred_rows = read_csv_rows(pred_path)
    req_header, req_rows = read_csv_rows(req_path)

    if pred_header != expected_cols:
        errors.append(f"colunas divergentes: esperado {expected_cols}, obtido {pred_header}")

    if len(pred_rows) != expected_count:
        errors.append(f"linhas: esperado {expected_count}, obtido {len(pred_rows)}")

    if not all(col in req_header for col in KEY_COLS):
        errors.append(f"pedidos sem colunas de chave {KEY_COLS}: {req_header}")
    elif all(col in pred_header for col in KEY_COLS):
        req_keys = [tuple(r[c] for c in KEY_COLS) for r in req_rows]
        pred_keys = [tuple(r[c] for c in KEY_COLS) for r in pred_rows]
        if pred_keys != req_keys:
            req_set = set(req_keys)
            pred_set = set(pred_keys)
            missing = len(req_set - pred_set)
            extra = len(pred_set - req_set)
            dups = len(pred_keys) - len(pred_set)
            if missing or extra or dups:
                errors.append(
                    f"chaves nao batem (faltando={missing}, extras={extra}, duplicadas={dups})"
                )
            else:
                errors.append("chaves presentes, mas fora da ordem dos pedidos")

    empty_or_invalid = 0
    before_feita_em = 0
    deltas_min: list[float] = []

    if "feita_em" in pred_header and "chegada_prevista" in pred_header:
        for row in pred_rows:
            dt_feita = parse_timestamp(row.get("feita_em", ""))
            dt_prev = parse_timestamp(row.get("chegada_prevista", ""))
            if dt_feita is None or dt_prev is None:
                empty_or_invalid += 1
                continue
            delta_s = (dt_prev - dt_feita).total_seconds()
            if delta_s < 0:
                before_feita_em += 1
            deltas_min.append(delta_s / 60.0)

    if empty_or_invalid:
        errors.append(f"previsoes vazias/invalidas={empty_or_invalid}")
    if before_feita_em:
        errors.append(f"previsoes anteriores a feita_em={before_feita_em}")

    stats_str = ""
    if deltas_min:
        mn = min(deltas_min)
        med = statistics.median(deltas_min)
        mx = max(deltas_min)
        stats_str = f" | delta_min(min={mn:.2f}, mediana={med:.2f}, max={mx:.2f})"

    if errors:
        print(f"FALHOU | {label}: {'; '.join(errors)}{stats_str}")
        return False

    print(f"PASSOU | {label}: {len(pred_rows)} linhas, chaves 1:1 OK{stats_str}")
    return True


def check_eventos(
    eventos_path: Path,
    expected_cols: list[str],
) -> tuple[bool, dict[str, str]]:
    errors: list[str] = []
    evento_to_detector: dict[str, str] = {}

    if not eventos_path.is_file():
        print(f"FALHOU | eventos.csv: arquivo nao encontrado ({eventos_path})")
        return False, evento_to_detector

    header, rows = read_csv_rows(eventos_path)
    if header != expected_cols:
        errors.append(f"colunas divergentes: esperado {expected_cols}, obtido {header}")
    if not rows:
        errors.append("arquivo sem eventos")
    sem_detector = sum(1 for r in rows if not (r.get("modelo_detector") or "").strip())
    if sem_detector:
        errors.append(f"{sem_detector} linhas sem modelo_detector")

    seen_ids: set[str] = set()
    dup_ids = 0
    empty_ids = 0
    bad_conf = 0

    for row in rows:
        ev_id = (row.get("id_evento") or "").strip()
        if not ev_id:
            empty_ids += 1
        elif ev_id in seen_ids:
            dup_ids += 1
        else:
            seen_ids.add(ev_id)
            evento_to_detector[ev_id] = (row.get("modelo_detector") or "").strip()

        raw_conf = (row.get("confianca") or "").strip()
        try:
            conf = float(raw_conf)
            if not math.isfinite(conf) or conf < 0.0 or conf > 1.0:
                bad_conf += 1
        except ValueError:
            bad_conf += 1

    if empty_ids:
        errors.append(f"id_evento vazio={empty_ids}")
    if dup_ids:
        errors.append(f"id_evento duplicado={dup_ids}")
    if bad_conf:
        errors.append(f"confianca fora de [0, 1] ou invalida={bad_conf}")

    if errors:
        print(f"FALHOU | eventos.csv: {'; '.join(errors)} ({len(rows)} linhas)")
        return False, evento_to_detector

    print(f"PASSOU | eventos.csv: {len(rows)} linhas, id_evento unico, confianca em [0, 1]")
    return True, evento_to_detector


def check_decisoes(
    decisoes_path: Path,
    expected_cols: list[str],
    evento_to_detector: dict[str, str],
) -> bool:
    errors: list[str] = []

    if not decisoes_path.is_file():
        print(f"FALHOU | decisoes.csv: arquivo nao encontrado ({decisoes_path})")
        return False

    header, rows = read_csv_rows(decisoes_path)
    if header != expected_cols:
        errors.append(f"colunas divergentes: esperado {expected_cols}, obtido {header}")
    if not rows:
        errors.append("arquivo sem decisoes")
    ids = [r.get("id_evento") for r in rows]
    if len(ids) != len(set(ids)):
        errors.append(f"{len(ids) - len(set(ids))} id_evento duplicados")
    datas_invalidas = sum(1 for r in rows if (r.get("decidido_em") or "").strip() and parse_timestamp(r["decidido_em"]) is None)
    if datas_invalidas:
        errors.append(f"{datas_invalidas} decidido_em invalidos")

    missing_ev = 0
    same_model = 0
    empty_triage_model = 0
    decided = 0
    undecided = 0

    for row in rows:
        ev_id = (row.get("id_evento") or "").strip()
        if ev_id not in evento_to_detector:
            missing_ev += 1
        else:
            det_model = evento_to_detector[ev_id]
            tri_model = (row.get("modelo_triagem") or "").strip()
            if not tri_model:
                empty_triage_model += 1
            elif tri_model == det_model:
                same_model += 1

        has_decision = all(
            (row.get(col) or "").strip() != ""
            for col in ("decisao_humana", "operador", "decidido_em")
        )
        if has_decision:
            decided += 1
        else:
            undecided += 1

    if missing_ev:
        errors.append(f"id_evento ausente em eventos.csv={missing_ev}")
    if empty_triage_model:
        errors.append(f"modelo_triagem vazio={empty_triage_model}")
    if same_model:
        errors.append(f"modelo_triagem igual a modelo_detector={same_model}")
    if undecided:
        errors.append(f"linhas sem decisao humana={undecided} (preenchidas={decided}/{len(rows)})")

    if errors:
        print(f"FALHOU | decisoes.csv: {'; '.join(errors)}")
        return False

    print(
        f"PASSOU | decisoes.csv: {len(rows)} linhas, todos id_evento validos, "
        f"modelo_triagem != modelo_detector, decisoes preenchidas={decided}/{len(rows)}"
    )
    return True


def check_url(base_url: str) -> bool:
    url = base_url.rstrip("/")
    ok = True

    # 1. GET /health
    health_url = f"{url}/health"
    t0 = time.perf_counter()
    try:
        req = urllib.request.Request(health_url, method="GET")
        with urllib.request.urlopen(req, timeout=5.0) as resp:
            status = resp.status
            _ = resp.read()
        elapsed = time.perf_counter() - t0
        if status != 200 or elapsed >= 1.3:
            print(f"FALHOU | GET /health: status={status}, tempo={elapsed:.3f}s (limite < 1.3s)")
            ok = False
        else:
            print(f"PASSOU | GET /health: status={status}, tempo={elapsed:.3f}s")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        elapsed = time.perf_counter() - t0
        print(f"FALHOU | GET /health: erro={exc} ({elapsed:.3f}s)")
        ok = False

    # 2. POST /signals com 3 trechos de exemplo
    signals_url = f"{url}/signals"
    payload = {
        "at": "2026-01-03T14:10:00Z",
        "segments": [
            {
                "id": "seg-bus-371-1",
                "mode": "bus",
                "line": "371",
                "from": {
                    "stopId": "3065O00003C0",
                    "name": "Silva Mourao",
                    "location": {"lat": -22.8985, "lng": -43.2951},
                },
                "to": {
                    "stopId": "3065O00004C0",
                    "name": "Estevao Silva",
                    "location": {"lat": -22.8962, "lng": -43.2918},
                },
                "geometry": [
                    {"lat": -22.8985, "lng": -43.2951},
                    {"lat": -22.8962, "lng": -43.2918},
                ],
                "durationSeconds": 120,
            },
            {
                "id": "seg-bus-202-1",
                "mode": "bus",
                "line": "202",
                "from": {
                    "stopId": "1014O00094C0",
                    "name": "Joaquim Murtinho, 802",
                    "location": {"lat": -22.9154, "lng": -43.1852},
                },
                "to": {
                    "stopId": "1014O00074C0",
                    "name": "Joaquim Murtinho, 964",
                    "location": {"lat": -22.9168, "lng": -43.1869},
                },
                "geometry": [
                    {"lat": -22.9154, "lng": -43.1852},
                    {"lat": -22.9168, "lng": -43.1869},
                ],
                "durationSeconds": 90,
            },
            {
                "id": "seg-walk-1",
                "mode": "walk",
                "from": {"location": {"lat": -22.9035, "lng": -43.1776}, "name": "Origem"},
                "to": {
                    "stopId": "3065O00003C0",
                    "location": {"lat": -22.9041, "lng": -43.1782},
                    "name": "Ponto",
                },
                "geometry": [
                    {"lat": -22.9035, "lng": -43.1776},
                    {"lat": -22.9041, "lng": -43.1782},
                ],
                "durationSeconds": 180,
            },
        ],
    }

    body = json.dumps(payload).encode("utf-8")
    t0 = time.perf_counter()
    try:
        req = urllib.request.Request(
            signals_url,
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5.0) as resp:
            status = resp.status
            raw = resp.read().decode("utf-8")
        elapsed = time.perf_counter() - t0
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        elapsed = time.perf_counter() - t0
        print(f"FALHOU | POST /signals: erro={exc} ({elapsed:.3f}s)")
        return False

    sig_errors: list[str] = []
    if status != 200:
        sig_errors.append(f"status={status}")
    if elapsed >= 1.3:
        sig_errors.append(f"tempo={elapsed:.3f}s >= 1.3s")

    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        sig_errors.append(f"JSON invalido: {exc}")
        data = None

    if not isinstance(data, dict) or not isinstance(data.get("signals"), dict):
        sig_errors.append("campo 'signals' ausente ou nao e objeto")
    else:
        signals = data["signals"]
        if not signals:
            sig_errors.append("nenhum sinal devolvido para os trechos enviados")
        for seg_id, sig in signals.items():
            if not isinstance(sig, dict):
                sig_errors.append(f"{seg_id}: sinal nao e objeto")
                continue
            if not isinstance(sig.get("blocked"), bool):
                sig_errors.append(f"{seg_id}: blocked nao e booleano")
            reasons = sig.get("reasons")
            if not isinstance(reasons, list) or not all(isinstance(r, str) for r in reasons):
                sig_errors.append(f"{seg_id}: reasons nao e lista de textos")
            if "riskScore" in sig and sig["riskScore"] is not None:
                rs = sig["riskScore"]
                if isinstance(rs, bool) or not isinstance(rs, (int, float)) or not (0.0 <= rs <= 1.0):
                    sig_errors.append(f"{seg_id}: riskScore invalido ({rs})")
            if "delaySeconds" in sig and sig["delaySeconds"] is not None:
                ds = sig["delaySeconds"]
                if isinstance(ds, bool) or not isinstance(ds, (int, float)) or not math.isfinite(ds) or ds < 0:
                    sig_errors.append(f"{seg_id}: delaySeconds invalido ({ds})")

    if sig_errors:
        print(f"FALHOU | POST /signals: {'; '.join(sig_errors)}")
        ok = False
    else:
        print(
            f"PASSOU | POST /signals: status={status}, {len(data['signals'])} sinais validados, "
            f"tempo={elapsed:.3f}s"
        )

    return ok


def main() -> int:
    parser = argparse.ArgumentParser(description="Valida entrega da Trilha 1.")
    parser.add_argument(
        "--mobilidade-dir",
        default=os.environ.get("MOBILIDADE_DIR", DEFAULT_MOBILIDADE_DIR),
        help="Diretorio de referencia dos dados de mobilidade.",
    )
    parser.add_argument(
        "--base-dir",
        default=str(Path(__file__).resolve().parent),
        help="Diretorio onde estao os CSVs de entrega.",
    )
    parser.add_argument(
        "--url",
        default=None,
        help="URL base opcional do servico de sinais (testa /health e /signals).",
    )
    args = parser.parse_args()

    mob_dir = Path(args.mobilidade_dir)
    base_dir = Path(args.base_dir)
    ref_dir = mob_dir / "referencias"

    modelo_prev_cols = read_header(ref_dir / "modelo-previsoes.csv")
    modelo_ev_cols = read_header(ref_dir / "modelo-eventos.csv")
    modelo_dec_cols = read_header(ref_dir / "modelo-decisoes.csv")

    results: list[bool] = []

    results.append(
        check_previsoes(
            "previsoes-caso-principal.csv",
            base_dir / "previsoes-caso-principal.csv",
            mob_dir / "caso-principal" / "pedidos-de-previsao.csv",
            modelo_prev_cols,
            42480,
        )
    )
    results.append(
        check_previsoes(
            "previsoes-caso-adicional.csv",
            base_dir / "previsoes-caso-adicional.csv",
            mob_dir / "caso-adicional" / "pedidos-de-previsao.csv",
            modelo_prev_cols,
            226,
        )
    )

    ev_ok, evento_to_detector = check_eventos(base_dir / "eventos.csv", modelo_ev_cols)
    results.append(ev_ok)

    results.append(check_decisoes(base_dir / "decisoes.csv", modelo_dec_cols, evento_to_detector))

    if args.url:
        results.append(check_url(args.url))

    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
