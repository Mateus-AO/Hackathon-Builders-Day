/**
 * Detector de eventos por regras (Trilha 1, Nível 2) sobre um replay de GPS da SMTR.
 * Só olha registros já recebidos em `at`, como pede a regra de disponibilidade temporal.
 * `viagem_nao_saiu` fica de fora: o GTFS da maioria das linhas é por frequência.
 */
import type { LatLng, TransitEvent } from "@/domain/types";
import { distanceMeters } from "@/lib/routing";

export const DETECTOR_ID = "regras-gps-v1";

/** [veículo, instante do GPS, instante do recebimento, lat, lng, shape_id] */
export type ReplayRecord = [string, number, number, number, number, string];
export type Replay = {
  line: string;
  source: string;
  shapes: Record<string, { headsign: string; points: number[][]; stops: (string | number)[][] }>;
  records: ReplayRecord[];
};

const MAX_OFF_SHAPE_M = 60;
const MAX_GAP_S = 90;
const BUNCH_S = 120;
const RECENT_S = 600;

type Track = { vehicle: string; shape: string; samples: { t: number; s: number; off: number; location: LatLng }[] };

const iso = (t: number) => new Date(t * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
const clock = (t: number) => iso(t).slice(11);
const minutes = (s: number) => Math.round(s / 60);

function measure(points: number[][]): { at: LatLng; s: number }[] {
  let s = 0;
  return points.map((p, i) => {
    const at = { lat: p[0]!, lng: p[1]! };
    if (i) s += distanceMeters({ lat: points[i - 1]![0]!, lng: points[i - 1]![1]! }, at);
    return { at, s };
  });
}

/** Projeta no segmento mais próximo do traçado: distância percorrida e distância até ele. */
function project(path: { at: LatLng; s: number }[], p: LatLng): { s: number; off: number } {
  const kx = Math.cos((p.lat * Math.PI) / 180) * 111_320;
  const ky = 110_540;
  let best = { s: 0, off: Infinity };
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const ax = (a.at.lng - p.lng) * kx;
    const ay = (a.at.lat - p.lat) * ky;
    const dx = (b.at.lng - a.at.lng) * kx;
    const dy = (b.at.lat - a.at.lat) * ky;
    const len2 = dx * dx + dy * dy;
    const f = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const off = Math.hypot(ax + f * dx, ay + f * dy);
    if (off < best.off) best = { off, s: a.s + f * (b.s - a.s) };
  }
  return best;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Candidatos em `at` (epoch em segundos), no máximo um por tipo e sentido, o mais confiante primeiro. */
export function detectEvents(replay: Replay, at: number): TransitEvent[] {
  const paths = new Map(Object.entries(replay.shapes).map(([id, shape]) => [id, measure(shape.points)]));
  const tracks = new Map<string, Track>();
  for (const [vehicle, t, received, lat, lng, shape] of replay.records) {
    const path = paths.get(shape);
    if (!path || t >= at || received >= at || t < at - 5400) continue;
    const key = `${vehicle}|${shape}`;
    let track = tracks.get(key);
    if (!track) tracks.set(key, (track = { vehicle, shape, samples: [] }));
    const location = { lat, lng };
    track.samples.push({ t, location, ...project(path, location) });
  }
  for (const track of tracks.values()) track.samples.sort((a, b) => a.t - b.t);

  const best = new Map<string, TransitEvent>();
  const propose = (shape: string, event: Omit<TransitEvent, "id" | "detectedAt" | "line" | "detector">) => {
    const key = `${event.kind}:${shape}`;
    if ((best.get(key)?.confidence ?? 0) >= event.confidence) return;
    best.set(key, {
      id: `ev-${replay.line}-${event.kind}-${shape}-${at}`,
      detectedAt: iso(at),
      line: replay.line,
      detector: DETECTOR_ID,
      ...event,
      confidence: Math.round(event.confidence * 100) / 100,
    });
  };

  for (const [shapeId, shape] of Object.entries(replay.shapes)) {
    const path = paths.get(shapeId)!;
    const own = [...tracks.values()].filter((t) => t.shape === shapeId);

    // Comboio e buraco: passagens interpoladas em cada ponto (sem os dois de cada ponta).
    for (const [stopId, name, lat, lng] of shape.stops.slice(2, -2)) {
      const location = { lat: Number(lat), lng: Number(lng) };
      const { s } = project(path, location);
      const passes: { t: number; vehicle: string }[] = [];
      for (const { vehicle, samples } of own) {
        for (let i = 1; i < samples.length; i++) {
          const a = samples[i - 1]!;
          const b = samples[i]!;
          if (a.off > MAX_OFF_SHAPE_M || b.off > MAX_OFF_SHAPE_M || b.t - a.t > MAX_GAP_S) continue;
          if (a.s < s && b.s >= s && b.s - a.s <= 1500) {
            passes.push({ vehicle, t: Math.round(a.t + ((s - a.s) / (b.s - a.s)) * (b.t - a.t)) });
          }
        }
      }
      passes.sort((x, y) => x.t - y.t);
      if (passes.length < 2) continue;
      const base = { stopId: String(stopId), location };

      for (let i = 1; i < passes.length; i++) {
        const prev = passes[i - 1]!;
        const next = passes[i]!;
        const gap = next.t - prev.t;
        if (prev.vehicle === next.vehicle || gap >= BUNCH_S || at - next.t > RECENT_S) continue;
        propose(shapeId, {
          ...base,
          kind: "comboio",
          vehicleId: next.vehicle,
          description: `Dois ônibus da linha ${replay.line} com ${gap} s de diferença no ponto ${name}, sentido ${shape.headsign}.`,
          evidence: `GPS SMTR: ${prev.vehicle} às ${clock(prev.t)} e ${next.vehicle} às ${clock(next.t)}`,
          confidence: 0.55 + 0.4 * (1 - gap / BUNCH_S),
        });
      }

      const intervals = passes.slice(1).map((p, i) => p.t - passes[i]!.t);
      const last = passes[passes.length - 1]!;
      const current = at - last.t;
      if (intervals.length >= 3) {
        const usual = median(intervals);
        if (current >= 600 && current > 2 * usual) {
          // O shape_id do GPS troca de sentido: outro ônibus da linha visto no ponto depois desmente o buraco.
          const seenSince = replay.records.some(
            ([vehicle, t, received, la, ln]) =>
              vehicle !== last.vehicle && t > last.t + 60 && t < at && received < at &&
              distanceMeters({ lat: la, lng: ln }, location) <= MAX_OFF_SHAPE_M,
          );
          if (!seenSince) propose(shapeId, {
            ...base,
            kind: "buraco",
            description: `${minutes(current)} min sem ônibus da linha ${replay.line} no ponto ${name}, sentido ${shape.headsign}. A mediana é ${minutes(usual)} min.`,
            evidence: `GPS SMTR: última passagem ${last.vehicle} às ${clock(last.t)}; ${intervals.length} intervalos anteriores`,
            confidence: Math.min(0.9, 0.4 + current / usual / 10),
          });
        }
      }
    }

    // Atraso (parado no meio do trajeto) e desvio (longe do traçado), nos últimos minutos.
    const length = path[path.length - 1]?.s ?? 0;
    for (const { vehicle, samples } of own) {
      const recent = samples.filter((p) => p.t >= at - 420);
      if (recent.length < 8) continue;
      const first = recent[0]!;
      const last = recent[recent.length - 1]!;
      const span = last.t - first.t;
      if (span < 300 || at - last.t > 120) continue;
      const where = `linha ${replay.line}, sentido ${shape.headsign}`;
      const evidence = `GPS SMTR: ${recent.length} registros de ${vehicle} entre ${clock(first.t)} e ${clock(last.t)}`;
      const midRoute = last.s > 500 && last.s < length - 500;
      if (midRoute && recent.every((p) => p.off <= MAX_OFF_SHAPE_M && distanceMeters(p.location, last.location) < 100)) {
        propose(shapeId, {
          kind: "atraso",
          vehicleId: vehicle,
          location: last.location,
          description: `Ônibus ${vehicle} (${where}) parado há ${minutes(span)} min no meio do trajeto.`,
          evidence,
          confidence: Math.min(0.85, 0.35 + span / 900),
        });
      }
      // Longe de todos os traçados da linha (não só do informado) e andando: parado longe é garagem.
      const offRoute = () => recent.every((p) => [...paths.values()].every((other) => project(other, p.location).off > 300));
      const moving = recent.some((p) => distanceMeters(p.location, first.location) > 300);
      if (recent.every((p) => p.off > 300) && moving && offRoute()) {
        propose(shapeId, {
          kind: "desvio",
          vehicleId: vehicle,
          location: last.location,
          description: `Ônibus ${vehicle} (linha ${replay.line}) a mais de 300 m dos traçados da linha por ${minutes(span)} min.`,
          evidence,
          confidence: 0.55,
        });
      }
    }
  }
  return [...best.values()].sort((a, b) => b.confidence - a.confidence);
}
