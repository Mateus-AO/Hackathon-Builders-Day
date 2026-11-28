import type { LatLng } from "@/domain/types";

const METERS_PER_DEGREE = 111_320;

/**
 * Menor distância de `point` ao traçado, em metros. Usa projeção plana local,
 * com erro desprezível na escala de uma cidade.
 */
export function distanceToPathMeters(point: LatLng, path: readonly LatLng[]): number {
  const lngScale = Math.cos((point.lat * Math.PI) / 180);
  const project = ({ lat, lng }: LatLng) => ({
    x: (lng - point.lng) * lngScale * METERS_PER_DEGREE,
    y: (lat - point.lat) * METERS_PER_DEGREE,
  });

  let best = Infinity;
  for (let i = 0; i < path.length; i++) {
    const a = project(path[i]!);
    const b = project(path[i + 1] ?? path[i]!);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    // `point` é a origem: acha o ponto de a→b mais próximo dela.
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lengthSquared));
    best = Math.min(best, Math.hypot(a.x + t * dx, a.y + t * dy));
  }
  return best;
}
