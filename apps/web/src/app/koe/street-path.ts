import type { LatLng } from "@/domain/types";

/**
 * Traçado pelas ruas para desenhar no mapa (só visual, não muda a rota calculada).
 * Usa o OSRM público do OpenStreetMap: perfil a pé para caminhadas, de carro para ônibus.
 * Se o serviço falhar ou demorar, quem chama fica com a linha reta entre as paradas.
 */
const BASE = { foot: "https://routing.openstreetmap.de/routed-foot/route/v1/foot", car: "https://routing.openstreetmap.de/routed-car/route/v1/driving" } as const;
const MAX_POINTS = 25;
const cache = new Map<string, Promise<[number, number][] | null>>();

/** Mantém o primeiro e o último ponto e espaça o resto, para caber no limite do serviço. */
export function samplePoints(points: readonly LatLng[], max = MAX_POINTS): LatLng[] {
  if (points.length <= max) return [...points];
  const out: LatLng[] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.round((i * (points.length - 1)) / (max - 1))]!);
  return out;
}

export function streetPath(profile: keyof typeof BASE, points: readonly LatLng[]): Promise<[number, number][] | null> {
  const pts = samplePoints(points);
  if (pts.length < 2) return Promise.resolve(null);
  const coords = pts.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(";");
  const url = `${BASE[profile]}/${coords}?overview=full&geometries=geojson`;
  let hit = cache.get(url);
  if (!hit) {
    hit = fetch(url, { signal: AbortSignal.timeout(5000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { routes?: { geometry?: { coordinates?: [number, number][] } }[] } | null) => {
        const line = j?.routes?.[0]?.geometry?.coordinates;
        return line && line.length >= 2 ? line.map(([lng, lat]) => [lat, lng] as [number, number]) : null;
      })
      .catch(() => null);
    cache.set(url, hit);
  }
  return hit;
}
