#!/usr/bin/env python3
"""Compile Theo's arrival predictions into the snapshot the chat and the router read.

Usage:
    python3 apps/web/scripts/build-arrivals-snapshot.py \
        <pedidos-de-previsao.csv> apps/model/previsoes-caso-principal.csv \
        apps/web/src/lib/arrivals/data/arrivals-snapshot.json [feita_em]

`pedidos-de-previsao.csv` is the official request file from
jucmaluco/builders-day-rio (mobilidade/caso-principal). It is joined row by row
with the model's predictions, which keep the request order, to recover the line
(`servico`) of each predicted vehicle. Only the requests made at `feita_em`
(default 2026-01-03T14:10:00Z) are kept, and for each stop and line the soonest
arrivals are stored as seconds after that instant.
"""

import csv
import json
import sys
from collections import defaultdict
from datetime import datetime

KEEP_PER_LINE = 3


def epoch(value: str) -> float:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def main() -> None:
    requests_path, predictions_path, output_path = sys.argv[1:4]
    snapshot_at = sys.argv[4] if len(sys.argv) > 4 else "2026-01-03T14:10:00Z"
    with open(requests_path, encoding="utf-8-sig", newline="") as f:
        requests = list(csv.DictReader(f))
    with open(predictions_path, encoding="utf-8-sig", newline="") as f:
        predictions = list(csv.DictReader(f))
    if len(requests) != len(predictions):
        sys.exit(f"{len(requests)} requests but {len(predictions)} predictions")

    base = epoch(snapshot_at)
    arrivals: dict[str, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    for request, prediction in zip(requests, predictions):
        key = (request["feita_em"], request["id_veiculo"], request["stop_id"])
        if key != (prediction["feita_em"], prediction["id_veiculo"], prediction["stop_id"]):
            sys.exit(f"row mismatch: {key}")
        line = request["servico"].strip()
        if request["feita_em"] != snapshot_at or not line or not prediction["chegada_prevista"]:
            continue
        seconds = round(epoch(prediction["chegada_prevista"]) - base)
        arrivals[request["stop_id"]][line].append(max(0, seconds))

    stops = {
        stop: {line: sorted(times)[:KEEP_PER_LINE] for line, times in sorted(lines.items())}
        for stop, lines in sorted(arrivals.items())
    }
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "version": 1,
                "snapshotAt": snapshot_at,
                "source": "Modelo de chegada do Theo (apps/model, heurística no traçado) sobre GPS SMTR",
                "stops": stops,
            },
            f,
            ensure_ascii=False,
            separators=(",", ":"),
        )
    print(f"{sum(len(v) for v in stops.values())} stop×line pairs at {len(stops)} stops -> {output_path}")


if __name__ == "__main__":
    main()
