import type { Stop, TransitMode, VehicleSegment, WalkSegment } from "@/domain/types";
import rioBusDataset from "./data/rio-gtfs-graph.json";
import { createSpatialStopIndex, walkDurationSeconds } from "./geo";
import { RIO_METRO_VLT_DATASET } from "./metro-vlt";
import type {
  CompactPattern,
  CompactStopTuple,
  CompactTransitDataset,
  GraphEdge,
  TransitGraph,
} from "./types";

const DEFAULT_BUS_FARE_CENTS = 500;
const DEFAULT_HEADWAY_SECONDS = 900;
const DEFAULT_TRANSFER_RADIUS_METERS = 220;
const MAX_TRANSFERS_PER_STOP = 8;

export type GtfsTextFiles = {
  readonly stops: string;
  readonly routes: string;
  readonly trips: string;
  readonly stopTimes: string;
  readonly frequencies?: string;
  readonly fareAttributes?: string;
  readonly fareRules?: string;
};

/**
 * Minimal RFC-4180 CSV parser for GTFS `.txt` files (handles BOM, CRLF, and quoted fields).
 */
export function parseGtfsCsv(raw: string): Record<string, string>[] {
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      if (row.length > 1 || (row[0] !== undefined && row[0].length > 0)) {
        rows.push(row);
      }
      row = [];
    } else if (ch !== "\r") {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || (row[0] !== undefined && row[0].length > 0)) {
      rows.push(row);
    }
  }

  const header = rows[0];
  if (!header) return [];

  const result: Record<string, string>[] = [];
  for (let r = 1; r < rows.length; r++) {
    const values = rows[r];
    if (!values) continue;
    const record: Record<string, string> = {};
    for (let c = 0; c < header.length; c++) {
      const key = header[c]?.trim();
      if (key) {
        record[key] = (values[c] ?? "").trim();
      }
    }
    result.push(record);
  }
  return result;
}

function parseGtfsTimeSeconds(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parts = value.split(":");
  if (parts.length !== 3) return undefined;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  const s = Number(parts[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s)) return undefined;
  return h * 3600 + m * 60 + s;
}

function routeTypeToMode(routeType: string | undefined): TransitMode {
  const code = (routeType ?? "3").trim();
  if (code === "1" || code === "400" || code === "401" || code === "402") return "metro";
  if (code === "0" || code === "900") return "vlt";
  return "bus";
}

/**
 * Parses standard/extended GTFS text tables directly into a `CompactTransitDataset`.
 */
export function buildDatasetFromGtfs(
  files: GtfsTextFiles,
  source = "GTFS",
): CompactTransitDataset {
  const farePrices = new Map<string, number>();
  if (files.fareAttributes) {
    for (const row of parseGtfsCsv(files.fareAttributes)) {
      const id = row.fare_id;
      const price = Number(row.price);
      if (id && Number.isFinite(price)) {
        farePrices.set(id, Math.round(price * 100));
      }
    }
  }

  const routeFares = new Map<string, number>();
  if (files.fareRules) {
    for (const row of parseGtfsCsv(files.fareRules)) {
      const rid = row.route_id;
      const fid = row.fare_id;
      if (rid && fid) {
        const price = farePrices.get(fid);
        if (price !== undefined) routeFares.set(rid, price);
      }
    }
  }

  const routes = new Map<string, Record<string, string>>();
  for (const row of parseGtfsCsv(files.routes)) {
    if (row.route_id) routes.set(row.route_id, row);
  }

  const stopsById = new Map<string, CompactStopTuple>();
  for (const row of parseGtfsCsv(files.stops)) {
    const id = row.stop_id;
    const lat = Number(row.stop_lat);
    const lng = Number(row.stop_lon);
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    stopsById.set(id, [id, row.stop_name || id, lat, lng]);
  }

  const headwaysByTrip = new Map<string, number>();
  if (files.frequencies) {
    for (const row of parseGtfsCsv(files.frequencies)) {
      const tid = row.trip_id;
      const hw = Number(row.headway_secs);
      if (tid && Number.isFinite(hw) && hw > 0 && !headwaysByTrip.has(tid)) {
        headwaysByTrip.set(tid, Math.max(180, Math.min(3600, Math.round(hw))));
      }
    }
  }

  const canonicalTrips = new Map<string, Record<string, string>>();
  for (const row of parseGtfsCsv(files.trips)) {
    const rid = row.route_id;
    if (!rid || !routes.has(rid)) continue;
    const key = `${rid}:${row.direction_id || "0"}`;
    if (!canonicalTrips.has(key)) {
      canonicalTrips.set(key, row);
    }
  }

  const selectedTripIds = new Set<string>();
  for (const trip of canonicalTrips.values()) {
    if (trip.trip_id) selectedTripIds.add(trip.trip_id);
  }

  const stopTimesByTrip = new Map<string, Array<{ seq: number; stopId: string; time?: number }>>();
  for (const row of parseGtfsCsv(files.stopTimes)) {
    const tid = row.trip_id;
    const sid = row.stop_id;
    if (!tid || !sid || !selectedTripIds.has(tid) || !stopsById.has(sid)) continue;
    const seq = Number(row.stop_sequence);
    if (!Number.isFinite(seq)) continue;
    const time = parseGtfsTimeSeconds(row.arrival_time) ?? parseGtfsTimeSeconds(row.departure_time);
    const list = stopTimesByTrip.get(tid);
    const entry = { seq, stopId: sid, ...(time !== undefined && { time }) };
    if (list) list.push(entry);
    else stopTimesByTrip.set(tid, [entry]);
  }

  const stopIndexMap = new Map<string, number>();
  const stopsOut: CompactStopTuple[] = [];
  const internStop = (sid: string): number => {
    const existing = stopIndexMap.get(sid);
    if (existing !== undefined) return existing;
    const tuple = stopsById.get(sid)!;
    const idx = stopsOut.length;
    stopIndexMap.set(sid, idx);
    stopsOut.push(tuple);
    return idx;
  };

  const patternsOut: CompactPattern[] = [];
  for (const [key, trip] of canonicalTrips) {
    const tid = trip.trip_id;
    const rid = trip.route_id;
    if (!tid || !rid) continue;
    const seqRows = stopTimesByTrip.get(tid);
    if (!seqRows || seqRows.length < 2) continue;
    seqRows.sort((a, b) => a.seq - b.seq);

    const route = routes.get(rid);
    const mode = routeTypeToMode(route?.route_type);
    const line = route?.route_short_name || trip.trip_short_name || rid;
    const defaultFare = mode === "metro" ? 750 : mode === "vlt" ? 470 : DEFAULT_BUS_FARE_CENTS;
    const fareCents = routeFares.get(rid) ?? defaultFare;
    const headwaySeconds = headwaysByTrip.get(tid) ?? DEFAULT_HEADWAY_SECONDS;

    const stopIndices: number[] = [];
    const durations: number[] = [];
    let prevSid: string | undefined;
    let prevTime: number | undefined;

    for (const entry of seqRows) {
      if (entry.stopId === prevSid) continue;
      const idx = internStop(entry.stopId);
      if (prevSid !== undefined) {
        const delta =
          prevTime !== undefined && entry.time !== undefined && entry.time > prevTime
            ? Math.max(20, Math.min(3600, entry.time - prevTime))
            : 120;
        durations.push(delta);
      }
      stopIndices.push(idx);
      prevSid = entry.stopId;
      prevTime = entry.time;
    }

    if (stopIndices.length >= 2) {
      patternsOut.push({
        id: key,
        line,
        mode,
        fareCents,
        headwaySeconds,
        stops: stopIndices,
        durations,
      });
    }
  }

  return { version: 1, source, stops: stopsOut, patterns: patternsOut };
}

export function mergeDatasets(
  base: CompactTransitDataset,
  ...extras: CompactTransitDataset[]
): CompactTransitDataset {
  const stops: CompactStopTuple[] = [...base.stops];
  const stopIdToIdx = new Map<string, number>(stops.map((s, i) => [s[0], i]));
  const patterns: CompactPattern[] = [...base.patterns];
  const sources = [base.source];

  for (const extra of extras) {
    sources.push(extra.source);
    const remap = extra.stops.map((tuple) => {
      const existing = stopIdToIdx.get(tuple[0]);
      if (existing !== undefined) return existing;
      const idx = stops.length;
      stopIdToIdx.set(tuple[0], idx);
      stops.push(tuple);
      return idx;
    });

    for (const pattern of extra.patterns) {
      patterns.push({
        ...pattern,
        stops: pattern.stops.map((oldIdx) => remap[oldIdx] ?? 0),
      });
    }
  }

  return {
    version: 1,
    source: sources.join(" + "),
    stops,
    patterns,
  };
}

/**
 * Builds the in-memory directed Transit Graph (vehicle edges + walking transfer edges + spatial index).
 */
export function loadTransitGraph(
  dataset: CompactTransitDataset,
  options: { readonly transferRadiusMeters?: number } = {},
): TransitGraph {
  const transferRadiusMeters = options.transferRadiusMeters ?? DEFAULT_TRANSFER_RADIUS_METERS;

  const stops: Stop[] = dataset.stops.map(([stopId, name, lat, lng]) => ({
    stopId,
    name,
    location: { lat, lng },
  }));

  const stopIndexById = new Map<string, number>(stops.map((s, i) => [s.stopId, i]));
  const edgesByStop: GraphEdge[][] = stops.map(() => []);
  const edgeById = new Map<string, GraphEdge>();

  for (const pattern of dataset.patterns) {
    for (let i = 0; i < pattern.stops.length - 1; i++) {
      const fromIdx = pattern.stops[i];
      const toIdx = pattern.stops[i + 1];
      if (fromIdx === undefined || toIdx === undefined || fromIdx === toIdx) continue;
      const fromStop = stops[fromIdx];
      const toStop = stops[toIdx];
      if (!fromStop || !toStop) continue;

      const durationSeconds = pattern.durations[i] ?? 120;
      const id = `${pattern.mode}:${pattern.id}:${fromStop.stopId}->${toStop.stopId}`;
      if (edgeById.has(id)) continue;

      const segment: VehicleSegment = {
        id,
        mode: pattern.mode,
        line: pattern.line,
        from: fromStop,
        to: toStop,
        geometry: [fromStop.location, toStop.location],
        durationSeconds,
      };

      const edge: GraphEdge = {
        kind: "vehicle",
        id,
        fromIdx,
        toIdx,
        mode: pattern.mode,
        patternId: pattern.id,
        line: pattern.line,
        durationSeconds,
        fareCents: pattern.fareCents,
        headwaySeconds: pattern.headwaySeconds,
        segment,
      };

      edgesByStop[fromIdx]?.push(edge);
      edgeById.set(id, edge);
    }
  }

  const spatialIndex = createSpatialStopIndex(stops);

  // Add walking transfer edges between nearby stops so passengers can transfer across lines and modes.
  for (let fromIdx = 0; fromIdx < stops.length; fromIdx++) {
    const fromStop = stops[fromIdx];
    if (!fromStop) continue;
    const nearby = spatialIndex.findNearby(
      fromStop.location,
      transferRadiusMeters,
      MAX_TRANSFERS_PER_STOP + 1,
    );

    let added = 0;
    for (const candidate of nearby) {
      if (candidate.stopIdx === fromIdx) continue;
      if (added >= MAX_TRANSFERS_PER_STOP) break;

      const toStop = candidate.stop;
      const durationSeconds = walkDurationSeconds(candidate.distanceMeters);
      const id = `walk:${fromStop.stopId}->${toStop.stopId}`;
      if (edgeById.has(id)) continue;

      const segment: WalkSegment = {
        id,
        mode: "walk",
        from: { location: fromStop.location, name: fromStop.name, stopId: fromStop.stopId },
        to: { location: toStop.location, name: toStop.name, stopId: toStop.stopId },
        geometry: [fromStop.location, toStop.location],
        durationSeconds,
      };

      const edge: GraphEdge = {
        kind: "walk",
        id,
        fromIdx,
        toIdx: candidate.stopIdx,
        durationSeconds,
        segment,
      };

      edgesByStop[fromIdx]?.push(edge);
      edgeById.set(id, edge);
      added++;
    }
  }

  return {
    source: dataset.source,
    stops,
    stopIndexById,
    edgesByStop,
    edgeById,
    spatialIndex,
  };
}

let cachedDefaultRioGraph: TransitGraph | undefined;

/**
 * Returns the memoized in-memory Rio de Janeiro multi-modal Transit Graph
 * (Prefeitura SMTR GTFS bus/BRT + MetrôRio + VLT Carioca).
 */
export function getDefaultRioGraph(): TransitGraph {
  if (!cachedDefaultRioGraph) {
    // TypeScript infers JSON arrays as `unknown[]` tuples; validate top-level shape cleanly.
    const busDataset = rioBusDataset as unknown as CompactTransitDataset;
    const merged = mergeDatasets(busDataset, RIO_METRO_VLT_DATASET);
    cachedDefaultRioGraph = loadTransitGraph(merged);
  }
  return cachedDefaultRioGraph;
}
