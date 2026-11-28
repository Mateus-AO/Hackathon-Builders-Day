import type { LatLng, RouteSegment, SegmentMode, TransitSignal, TransitSignalProvider } from "@/domain/types";
import { combineSignals } from "./combine";
import { distanceToPathMeters } from "./geo";

/** Área circular que afeta os trechos que passam por ela. */
export type SampleZone = {
  center: LatLng;
  radiusMeters: number;
  modes: readonly SegmentMode[];
  signal: TransitSignal;
};

function signalFor(segment: RouteSegment, zones: readonly SampleZone[]): TransitSignal {
  return combineSignals(
    zones
      .filter(
        (zone) =>
          zone.modes.includes(segment.mode) &&
          distanceToPathMeters(zone.center, segment.geometry) <= zone.radiusMeters,
      )
      .map((zone) => zone.signal),
  );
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
