#!/usr/bin/env python3
"""Compile Prefeitura do Rio GTFS (gtfs_schedule.zip) into a compact JSON transit dataset.

Usage:
    python3 apps/web/scripts/build-gtfs-graph.py /tmp/gtfs_schedule.zip \
        apps/web/src/lib/routing/data/rio-gtfs-graph.json

The output keeps all real SMTR bus/BRT stops and canonical route-direction patterns
with segment travel times, fares, and headways, formatted for fast in-memory loading
by apps/web/src/lib/routing.
"""

import csv
import io
import json
import math
import sys
import zipfile
from collections import defaultdict
from pathlib import Path


SERVICE_PRIORITY = {"S_REG": 0, "U_REG": 1, "D_REG": 2}
DEFAULT_BUS_FARE_CENTS = 500
DEFAULT_HEADWAY_SECONDS = 900
MIN_SEGMENT_SECONDS = 20
MAX_SEGMENT_SECONDS = 3600


def parse_gtfs_time(value: str) -> int | None:
    if not value:
        return None
    parts = value.strip().split(":")
    if len(parts) != 3:
        return None
    try:
        hours, minutes, seconds = int(parts[0]), int(parts[1]), int(parts[2])
        return hours * 3600 + minutes * 60 + seconds
    except ValueError:
        return None


def route_type_to_mode(route_type: str) -> str:
    code = route_type.strip()
    if code in ("1", "400", "401", "402"):
        return "metro"
    if code in ("0", "900"):
        return "vlt"
    return "bus"


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    rad = math.pi / 180.0
    dlat = (lat2 - lat1) * rad
    dlon = (lon2 - lon1) * rad
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1 * rad) * math.cos(lat2 * rad) * math.sin(dlon / 2) ** 2
    )
    return 6371000.0 * 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def build_dataset(gtfs_zip_path: Path) -> dict:
    with zipfile.ZipFile(gtfs_zip_path) as zf:
        fare_prices: dict[str, int] = {}
        if "fare_attributes.txt" in zf.namelist():
            with zf.open("fare_attributes.txt") as f:
                for row in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
                    try:
                        fare_prices[row["fare_id"]] = int(round(float(row["price"]) * 100))
                    except (KeyError, ValueError):
                        pass

        route_fares: dict[str, int] = {}
        if "fare_rules.txt" in zf.namelist():
            with zf.open("fare_rules.txt") as f:
                for row in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
                    rid = row.get("route_id", "")
                    fid = row.get("fare_id", "")
                    if rid and fid in fare_prices:
                        route_fares[rid] = fare_prices[fid]

        routes: dict[str, dict] = {}
        with zf.open("routes.txt") as f:
            for row in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
                routes[row["route_id"]] = row

        all_stops: dict[str, tuple[str, float, float]] = {}
        with zf.open("stops.txt") as f:
            for row in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
                try:
                    lat = round(float(row["stop_lat"]), 6)
                    lng = round(float(row["stop_lon"]), 6)
                except (KeyError, ValueError):
                    continue
                all_stops[row["stop_id"]] = (row.get("stop_name", "").strip() or row["stop_id"], lat, lng)

        headways: dict[str, list[int]] = defaultdict(list)
        if "frequencies.txt" in zf.namelist():
            with zf.open("frequencies.txt") as f:
                for row in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
                    try:
                        hw = int(row["headway_secs"])
                        if hw > 0:
                            headways[row["trip_id"]].append(hw)
                    except (KeyError, ValueError):
                        pass

        # Choose one canonical trip per (route_id, direction_id)
        canonical_trips: dict[tuple[str, str], tuple[int, dict]] = {}
        with zf.open("trips.txt") as f:
            for row in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
                rid = row.get("route_id", "")
                if rid not in routes:
                    continue
                direction = row.get("direction_id", "0") or "0"
                key = (rid, direction)
                prio = SERVICE_PRIORITY.get(row.get("service_id", ""), 9)
                if key not in canonical_trips or prio < canonical_trips[key][0]:
                    canonical_trips[key] = (prio, row)

        selected_trip_ids = {trip["trip_id"] for _, trip in canonical_trips.values()}
        stop_times_by_trip: dict[str, list[tuple[int, str, int | None]]] = defaultdict(list)
        with zf.open("stop_times.txt") as f:
            for row in csv.DictReader(io.TextIOWrapper(f, "utf-8-sig")):
                tid = row.get("trip_id", "")
                if tid not in selected_trip_ids:
                    continue
                sid = row.get("stop_id", "")
                if sid not in all_stops:
                    continue
                try:
                    seq = int(row["stop_sequence"])
                except (KeyError, ValueError):
                    continue
                t_sec = parse_gtfs_time(row.get("arrival_time", "")) or parse_gtfs_time(
                    row.get("departure_time", "")
                )
                stop_times_by_trip[tid].append((seq, sid, t_sec))

    # Build compact stop list containing only stops referenced by canonical patterns
    stop_id_to_idx: dict[str, int] = {}
    stops_out: list[list] = []

    def intern_stop(sid: str) -> int:
        idx = stop_id_to_idx.get(sid)
        if idx is not None:
            return idx
        name, lat, lng = all_stops[sid]
        idx = len(stops_out)
        stop_id_to_idx[sid] = idx
        stops_out.append([sid, name, lat, lng])
        return idx

    patterns_out: list[dict] = []
    for (rid, direction), (_, trip) in sorted(canonical_trips.items()):
        tid = trip["trip_id"]
        seq_rows = stop_times_by_trip.get(tid)
        if not seq_rows or len(seq_rows) < 2:
            continue
        seq_rows.sort(key=lambda item: item[0])

        route = routes[rid]
        line = (route.get("route_short_name") or trip.get("trip_short_name") or rid).strip()
        mode = route_type_to_mode(route.get("route_type", "3"))
        fare_cents = route_fares.get(rid, DEFAULT_BUS_FARE_CENTS)

        trip_headways = headways.get(tid)
        if trip_headways:
            trip_headways.sort()
            headway_secs = trip_headways[len(trip_headways) // 2]
        else:
            headway_secs = DEFAULT_HEADWAY_SECONDS
        headway_secs = max(180, min(3600, headway_secs))

        stop_indices: list[int] = []
        durations: list[int] = []
        prev_sid: str | None = None
        prev_time: int | None = None

        for _, sid, t_sec in seq_rows:
            if sid == prev_sid:
                continue
            s_idx = intern_stop(sid)
            if prev_sid is not None:
                if prev_time is not None and t_sec is not None and t_sec > prev_time:
                    delta = t_sec - prev_time
                else:
                    _, lat1, lng1 = all_stops[prev_sid]
                    _, lat2, lng2 = all_stops[sid]
                    dist = haversine_meters(lat1, lng1, lat2, lng2)
                    delta = int(round(dist / 5.5))  # ~20 km/h urban bus fallback
                delta = max(MIN_SEGMENT_SECONDS, min(MAX_SEGMENT_SECONDS, delta))
                durations.append(delta)
            stop_indices.append(s_idx)
            prev_sid = sid
            prev_time = t_sec

        if len(stop_indices) < 2:
            continue

        patterns_out.append(
            {
                "id": f"{rid}:{direction}",
                "line": line,
                "mode": mode,
                "fareCents": fare_cents,
                "headwaySeconds": headway_secs,
                "stops": stop_indices,
                "durations": durations,
            }
        )

    return {
        "version": 1,
        "source": "SMTR Prefeitura do Rio GTFS (gtfs_schedule.zip)",
        "stops": stops_out,
        "patterns": patterns_out,
    }


def main() -> None:
    if len(sys.argv) != 3:
        print(f"Usage: {sys.argv[0]} <gtfs_schedule.zip> <output.json>", file=sys.stderr)
        sys.exit(1)

    src = Path(sys.argv[1])
    dst = Path(sys.argv[2])
    dataset = build_dataset(src)
    dst.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(dataset, ensure_ascii=False, separators=(",", ":"))
    dst.write_text(raw, encoding="utf-8")
    print(
        f"Wrote {dst} ({len(raw) / 1024:.1f} KB): "
        f"{len(dataset['stops'])} stops, {len(dataset['patterns'])} patterns"
    )


if __name__ == "__main__":
    main()
