"""Gera o replay de uma linha para o detector de eventos (#31).

Uso: python3 build-replay.py <pasta mobilidade> <linha> <saida.json>
Dados: SMTR, Prefeitura do Rio de Janeiro (exemplos/linha-N e referencias/gtfs_schedule.zip).
"""
import csv, gzip, io, json, sys, zipfile
from collections import Counter
from datetime import datetime

root, line, out = sys.argv[1], sys.argv[2], sys.argv[3]


def epoch(text):
    return int(datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp())


records, seen = [], set()
with gzip.open(f"{root}/exemplos/linha-{line}/gps.jsonl.gz", "rt") as fh:
    for row in fh:
        minute = json.loads(row)
        received = epoch(minute["minuto_utc"])
        for r in minute["registros"]:
            key = (r["id_veiculo"], r["datetime"])
            if r["servico"] != line or key in seen:
                continue
            seen.add(key)
            records.append([str(r["id_veiculo"]), epoch(r["datetime"]), received,
                            round(float(r["latitude"]), 5), round(float(r["longitude"]), 5),
                            str(r.get("shape_id") or "")])

gtfs = zipfile.ZipFile(f"{root}/referencias/gtfs_schedule.zip")


def table(name):
    return csv.DictReader(io.TextIOWrapper(gtfs.open(name), "utf-8-sig"))


wanted = Counter(r[5] for r in records if r[5])
trips = {}
for t in table("trips.txt"):
    if t["shape_id"] in wanted:
        trips.setdefault(t["shape_id"], (t["trip_id"], t.get("trip_headsign", "")))
trip_ids = {trip: shape for shape, (trip, _) in trips.items()}
times = {}
for st in table("stop_times.txt"):
    if st["trip_id"] in trip_ids:
        times.setdefault(trip_ids[st["trip_id"]], []).append((int(st["stop_sequence"]), st["stop_id"]))
stops = {s["stop_id"]: s for s in table("stops.txt")}
points = {}
for p in table("shapes.txt"):
    if p["shape_id"] in trips:
        points.setdefault(p["shape_id"], []).append(
            (int(p["shape_pt_sequence"]), round(float(p["shape_pt_lat"]), 5), round(float(p["shape_pt_lon"]), 5)))

shapes = {}
for shape, (_, headsign) in trips.items():
    if shape not in times or shape not in points:
        continue
    shapes[shape] = {
        "headsign": headsign,
        "points": [[lat, lng] for _, lat, lng in sorted(points[shape])],
        "stops": [[s, stops[s]["stop_name"], round(float(stops[s]["stop_lat"]), 5), round(float(stops[s]["stop_lon"]), 5)]
                  for _, s in sorted(times[shape])],
    }
records.sort(key=lambda r: r[1])
json.dump({"line": line, "source": "SMTR, Prefeitura do Rio de Janeiro", "shapes": shapes, "records": records},
          open(out, "w"), ensure_ascii=False, separators=(",", ":"))
print(line, len(records), "registros", len(shapes), "traçados", records[0][1], records[-1][1])
