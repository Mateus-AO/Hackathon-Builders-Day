import type { LatLng, RouteSegment, SegmentMode, TransitSignal, TransitSignalProvider } from "@/domain/types";
import { distanceToPathMeters } from "./geo";

/** Área circular que afeta os trechos que passam por ela. */
export type SampleZone = {
  center: LatLng;
  radiusMeters: number;
  modes: readonly SegmentMode[];
  signal: TransitSignal;
};

function signalFor(segment: RouteSegment, zones: readonly SampleZone[]): TransitSignal {
  const hits = zones
    .filter(
      (zone) =>
        zone.modes.includes(segment.mode) &&
        distanceToPathMeters(zone.center, segment.geometry) <= zone.radiusMeters,
    )
    .map((zone) => zone.signal);

  const risks = hits.flatMap((hit) => hit.riskScore ?? []);
  const delays = hits.flatMap((hit) => hit.delaySeconds ?? []);
  return {
    blocked: hits.some((hit) => hit.blocked),
    ...(risks.length > 0 && { riskScore: Math.max(...risks) }),
    ...(delays.length > 0 && { delaySeconds: delays.reduce((total, delay) => total + delay, 0) }),
    reasons: hits.flatMap((hit) => hit.reasons),
  };
}

/** Provider determinístico por geografia, para funcionar com qualquer ID do GTFS. */
export function createStubTransitSignalProvider(zones: readonly SampleZone[]): TransitSignalProvider {
  return {
    source: "stub",
    async getSignals(segments) {
      return new Map(segments.map((segment) => [segment.id, signalFor(segment, zones)]));
    },
  };
}
