import type { LatLng, Place } from "@/domain/types";

/**
 * Link curto e sem estado para uma busca de rota: `/r/<código>/<origem>/<destino>`.
 *
 * O código são as 4 coordenadas com 4 casas decimais (~11 m), cada uma em 3 dígitos
 * base 36 contados a partir de um canto a sudoeste do Rio. Os nomes vão legíveis no
 * caminho, com `-` no lugar de espaço; `-` sozinho significa "sem nome".
 */
const BASE = { lat: -23.2, lng: -44 };
const SCALE = 1e4;
const WIDTH = 3;
const MAX = 36 ** WIDTH - 1;

export type ShortRoute = { origin: Place; destination: Place };

function packCoord(value: number, base: number): string | null {
  const n = Math.round((value - base) * SCALE);
  return n >= 0 && n <= MAX ? n.toString(36).padStart(WIDTH, "0") : null;
}

function unpackCoord(chunk: string, base: number): number {
  return Math.round(base * SCALE + parseInt(chunk, 36)) / SCALE;
}

function slug(name: string | undefined): string {
  const words = name?.trim().split(/\s+/).filter(Boolean) ?? [];
  return words.length > 0 ? encodeURIComponent(words.join("-")) : "-";
}

function unslug(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let text: string;
  try {
    text = decodeURIComponent(raw);
  } catch {
    return undefined;
  }
  return text.replace(/-+/g, " ").trim().slice(0, 120) || undefined;
}

/** Caminho curto (`/r/...`) para a busca, ou `null` se alguma coordenada sai da área coberta. */
export function shortRoutePath({ origin, destination }: ShortRoute): string | null {
  const points: LatLng[] = [origin.location, destination.location];
  const chunks = points.flatMap((p) => [packCoord(p.lat, BASE.lat), packCoord(p.lng, BASE.lng)]);
  if (chunks.some((c) => c === null)) return null;
  const names = [slug(origin.name), slug(destination.name)];
  while (names.at(-1) === "-") names.pop();
  return ["/r", chunks.join(""), ...names].join("/");
}

/** Lê os segmentos depois de `/r/`. */
export function parseShortRoute(segments: string[]): ShortRoute | null {
  const [code, fromName, toName] = segments;
  if (!code || !/^[0-9a-z]{12}$/.test(code)) return null;
  const [oLat, oLng, dLat, dLng] = [0, 1, 2, 3].map((i) =>
    unpackCoord(code.slice(i * WIDTH, (i + 1) * WIDTH), i % 2 === 0 ? BASE.lat : BASE.lng),
  ) as [number, number, number, number];
  const place = (lat: number, lng: number, name: string | undefined): Place =>
    name ? { location: { lat, lng }, name } : { location: { lat, lng } };
  return { origin: place(oLat, oLng, unslug(fromName)), destination: place(dLat, dLng, unslug(toName)) };
}
