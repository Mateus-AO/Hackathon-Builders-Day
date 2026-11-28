import type { RankCategory, RouteSegment, SegmentMode } from "@/domain/types";

/** Cores oficiais das linhas (mapas do Metrô Rio). VLT provisório. */
const LINE_COLORS: Record<string, { bg: string; ink: string }> = {
  "Metrô L1": { bg: "#F37021", ink: "#ffffff" },
  "Metrô L1/L4": { bg: "#F37021", ink: "#ffffff" },
  "Metrô L2": { bg: "#00A859", ink: "#ffffff" },
  "Metrô L4": { bg: "#FFC20E", ink: "#1a1400" },
};
const MODE_COLORS: Record<SegmentMode, { bg: string; ink: string }> = {
  bus: { bg: "#1d4ed8", ink: "#ffffff" },
  metro: { bg: "#F37021", ink: "#ffffff" },
  vlt: { bg: "#0098A6", ink: "#ffffff" },
  walk: { bg: "#9396b3", ink: "#ffffff" },
};

export function lineColor(segment: RouteSegment): { bg: string; ink: string } {
  if (segment.mode === "walk") return MODE_COLORS.walk;
  return LINE_COLORS[segment.line] ?? MODE_COLORS[segment.mode];
}

/** "Metrô L1/L4" → "L1/L4", "VLT L3" → "VLT 3", ônibus fica como veio. */
export function lineLabel(segment: RouteSegment): string {
  if (segment.mode === "walk") return "a pé";
  if (segment.mode === "metro") return segment.line.replace(/^Metrô\s*/, "");
  if (segment.mode === "vlt") return segment.line.replace(/^VLT\s*L?/, "VLT ");
  return segment.line;
}

export function modeName(mode: SegmentMode): string {
  return { bus: "Ônibus", metro: "Metrô", vlt: "VLT", walk: "A pé" }[mode];
}

export const CATEGORY_LABEL: Record<RankCategory, string> = {
  fastest: "Mais rápida",
  cheapest: "Mais barata",
  safest: "Menos risco",
};

export function minutes(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

export function fare(cents: number): string {
  if (cents === 0) return "Grátis";
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function walkSeconds(segments: readonly RouteSegment[]): number {
  return segments.filter((s) => s.mode === "walk").reduce((t, s) => t + s.durationSeconds, 0);
}

/** Pernas com veículo, para os selos de linha do card. */
export function rideLegs(segments: readonly RouteSegment[]): Leg[] {
  return toLegs(segments).filter((l) => l.first.mode !== "walk");
}

export function placeName(name: string | undefined, fallback: string): string {
  return name?.trim() || fallback;
}

/** Trechos seguidos na mesma linha (ou a pé) viram uma perna só: o grafo manda uma aresta por parada. */
export type Leg = {
  key: string;
  first: RouteSegment;
  last: RouteSegment;
  durationSeconds: number;
  /** Paradas percorridas no veículo. */
  hops: number;
  /** Arestas da perna, em ordem: cada `to` é uma parada (a última é o desembarque). */
  segments: RouteSegment[];
};

export function toLegs(segments: readonly RouteSegment[]): Leg[] {
  const legs: Leg[] = [];
  for (const s of segments) {
    const prev = legs.at(-1);
    const same = prev && prev.last.mode === s.mode && (s.mode === "walk" || (prev.last.mode !== "walk" && prev.last.line === s.line));
    if (prev && same) {
      prev.last = s;
      prev.durationSeconds += s.durationSeconds;
      prev.hops += 1;
      prev.segments.push(s);
    } else {
      legs.push({ key: s.id, first: s, last: s, durationSeconds: s.durationSeconds, hops: 1, segments: [s] });
    }
  }
  return legs;
}

/** Paradas intermediárias de uma perna: entre o embarque e o desembarque, sem repetir nomes seguidos. */
export function middleStops(leg: Leg): RouteSegment["to"][] {
  const out: RouteSegment["to"][] = [];
  for (const seg of leg.segments.slice(0, -1)) {
    const prev = out.at(-1);
    if (prev && prev.name === seg.to.name) continue;
    out.push(seg.to);
  }
  return out;
}

/** Formato do traço de cada modo, igual no mapa, no passo a passo e na legenda. */
export type LineShape = "rail" | "bus" | "walk";
export function lineShape(mode: RouteSegment["mode"]): LineShape {
  return mode === "walk" ? "walk" : mode === "bus" ? "bus" : "rail";
}
