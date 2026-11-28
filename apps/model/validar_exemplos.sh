#!/usr/bin/env bash
# Mede o modelo nas 5 linhas com gabarito, sem usar o sábado 21/11 (o dia dos exemplos) no histórico.
set -euo pipefail
cd "$(dirname "$0")"
D="${MOBILIDADE_DIR:-dados/mobilidade}"
mkdir -p saida
for L in 629 557 483 867 863; do
  E="$D/exemplos/linha-$L"
  python modelo_eta.py --gps "$E/gps.jsonl.gz" --gtfs "$D/referencias/gtfs_schedule.zip"     --pedidos "$E/pedidos-de-previsao.csv" --saida "saida/linha-$L.csv"     --historico "$D/historico/chegadas-observadas-2026-11-07.csv.gz" "$D/historico/chegadas-observadas-2026-11-14.csv.gz" >/dev/null
  echo "== linha $L"
  python "$D/scripts/avaliar_previsao.py" --previsoes "saida/linha-$L.csv"     --pedidos "$E/pedidos-de-previsao.csv" --chegadas "$E/chegadas-observadas.csv"
done
