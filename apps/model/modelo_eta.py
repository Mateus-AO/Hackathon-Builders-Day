import argparse
import bisect
import collections
import csv
import datetime as dt
import gzip
import io
import json
import math
import os
import statistics
import sys
import zipfile
from pathlib import Path

# Pasta `mobilidade/` do repositório oficial do evento (ver README).
OFFICIAL = Path(os.environ.get('MOBILIDADE_DIR') or Path(__file__).resolve().parent / 'dados' / 'mobilidade')
sys.path.insert(0, str(OFFICIAL / 'scripts'))
from baseline_previsao import abre_gps, dist_m, epoch, iso


def load_network(path):
    with zipfile.ZipFile(path) as z:
        def rows(name):
            with z.open(name) as f:
                yield from csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig'))
        stops = {r['stop_id']: (float(r['stop_lat']), float(r['stop_lon'])) for r in rows('stops.txt')}
        trip_shape = {}
        shape_trip = {}
        for r in rows('trips.txt'):
            trip_shape[r['trip_id']] = r['shape_id']
            shape_trip.setdefault(r['shape_id'], r['trip_id'])
        chosen = set(shape_trip.values())
        trip_stops = collections.defaultdict(list)
        for r in rows('stop_times.txt'):
            if r['trip_id'] in chosen and r['stop_id'] in stops:
                trip_stops[r['trip_id']].append((int(r['stop_sequence']), r['stop_id']))
        shapes = {shape: sorted(trip_stops[trip]) for shape, trip in shape_trip.items() if trip_stops[trip]}
    return stops, shapes


def load_history(paths):
    segments = collections.defaultdict(list)
    for path in paths:
        with gzip.open(path, 'rt', encoding='utf-8-sig', newline='') as f:
            groups = collections.defaultdict(list)
            for row in csv.DictReader(f):
                try:
                    groups[(row['id_veiculo'], row['shape_id'])].append((epoch(row['chegada_observada']), int(row['stop_sequence']), row['stop_id']))
                except (ValueError, KeyError):
                    continue
        for (_, shape), arrivals in groups.items():
            arrivals.sort()
            for left, right in zip(arrivals, arrivals[1:]):
                elapsed = right[0] - left[0]
                if right[1] == left[1] + 1 and 0 < elapsed <= 600:
                    segments[(shape, left[2], right[2])].append(elapsed)
    return {key: statistics.median(values) for key, values in segments.items()}


def load_gps(paths, vehicles):
    gps = collections.defaultdict(list)
    for path in paths:
        with abre_gps(path) as f:
            for line in f:
                item = json.loads(line)
                received = epoch(item['minuto_utc'])
                for row in item['registros']:
                    if row.get('id_veiculo') not in vehicles or row.get('latitude') is None or row.get('longitude') is None or not row.get('datetime'):
                        continue
                    observed = epoch(row['datetime'])
                    if not received - 600 <= observed <= received + 120:
                        continue
                    gps[row['id_veiculo']].append((observed, received, row['latitude'], row['longitude'], row.get('shape_id') or ''))
    for records in gps.values():
        records.sort(key=lambda r: r[0])
    return gps


def predict(request, gps, stops, shapes, segments):
    time = epoch(request['feita_em'])
    records = gps.get(request['id_veiculo'], [])
    end = bisect.bisect_left(records, (time,))
    begin = bisect.bisect_left(records, (time - 900,))
    available = [r for r in records[begin:end] if r[1] < time]
    target = request['stop_id']
    if not available or target not in stops:
        return iso(time + 600)
    last = available[-1]
    shape_stops = shapes.get(last[4], [])
    candidates = [i for i, (_, stop) in enumerate(shape_stops) if stop == target]
    if candidates and time - last[0] <= 300:
        target_index = candidates[0]
        # A geometrically nearest stop may already be behind the bus. Limit matching
        # to stops at or before the requested one and allow one following stop.
        first = max(0, target_index - 16)
        choices = range(first, target_index + 1)
        current = min(choices, key=lambda i: dist_m(last[2], last[3], *stops[shape_stops[i][1]]))
        steps = target_index - current
        if steps > 0:
            eta = 0.0
            for index in range(current, target_index):
                a, b = shape_stops[index][1], shape_stops[index + 1][1]
                eta += segments.get((last[4], a, b), 78.0)
            return iso(max(time, last[0] + eta))
    first_record = next((r for r in available if r[0] >= last[0] - 300), last)
    speed = dist_m(first_record[2], first_record[3], last[2], last[3]) / (last[0] - first_record[0]) if last[0] > first_record[0] else 0
    speed = min(max(speed, 8 / 3.6), 40 / 3.6)
    return iso(max(time, last[0] + 1.3 * dist_m(last[2], last[3], *stops[target]) / speed))


def main():
    parser = argparse.ArgumentParser(description='Previsão de chegada por tempos históricos entre paradas.')
    parser.add_argument('--gps', nargs='+', required=True)
    parser.add_argument('--gtfs', required=True)
    parser.add_argument('--pedidos', required=True)
    parser.add_argument('--historico', nargs='+', required=True)
    parser.add_argument('--saida', required=True)
    args = parser.parse_args()
    with open(args.pedidos, encoding='utf-8-sig', newline='') as f:
        requests = list(csv.DictReader(f))
    stops, shapes = load_network(args.gtfs)
    segments = load_history(args.historico)
    gps = load_gps(args.gps, {r['id_veiculo'] for r in requests})
    with open(args.saida, 'w', encoding='utf-8', newline='') as f:
        writer = csv.writer(f)
        writer.writerow(['feita_em', 'id_veiculo', 'stop_id', 'chegada_prevista'])
        for request in requests:
            writer.writerow([request['feita_em'], request['id_veiculo'], request['stop_id'], predict(request, gps, stops, shapes, segments)])
    print(f'{len(requests)} previsões gravadas em {args.saida}; {len(segments)} trechos históricos.')


if __name__ == '__main__':
    main()
