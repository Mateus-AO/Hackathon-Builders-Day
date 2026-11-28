import type { LatLng, RouteSegment, TransitMode } from "@/domain/types";

export function vehicleSegment(id: string, geometry: [LatLng, LatLng], mode: TransitMode = "bus"): RouteSegment {
  const stop = (stopId: string, location: LatLng) => ({ stopId, name: stopId, location });
  return {
    id,
    mode,
    line: "006",
    geometry,
    durationSeconds: 120,
    from: stop(`${id}-a`, geometry[0]),
    to: stop(`${id}-b`, geometry[1]),
  };
}
