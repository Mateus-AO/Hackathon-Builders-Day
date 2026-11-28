import { describe, expect, it } from "vitest";
import type { LatLng } from "@/domain/types";
import { createStubTransitSignalProvider, type SampleZone } from "./stub";
import { vehicleSegment } from "./test-segments";

const AT = "2026-11-28T14:00:00-03:00";

const closure: SampleZone = {
  center: { lat: -22.9, lng: -43.2 },
  radiusMeters: 100,
  modes: ["bus"],
  signal: { blocked: true, reasons: ["rua fechada"] },
};

// As duas pontas ficam a ~1 km do centro; só o meio do trecho cruza a zona.
const crossingEnds: [LatLng, LatLng] = [
  { lat: -22.9, lng: -43.21 },
  { lat: -22.9, lng: -43.19 },
];
const crossing = vehicleSegment("crossing", crossingEnds);
// Paralelo ao anterior, ~550 m ao norte.
const faraway = vehicleSegment("faraway", [
  { lat: -22.895, lng: -43.21 },
  { lat: -22.895, lng: -43.19 },
]);

describe("stub TransitSignalProvider", () => {
  it("blocks a segment that crosses a closed zone and leaves other segments clear", async () => {
    const signals = await createStubTransitSignalProvider([closure]).getSignals([crossing, faraway], AT);

    expect(signals.get("crossing")).toEqual({ blocked: true, reasons: ["rua fechada"] });
    expect(signals.get("faraway")).toEqual({ blocked: false, reasons: [] });
  });
});

describe("stub TransitSignalProvider zones", () => {
  it("only affects the modes a zone applies to", async () => {
    const metro = vehicleSegment("metro", crossingEnds, "metro");
    const signals = await createStubTransitSignalProvider([closure]).getSignals([metro], AT);

    expect(signals.get("metro")?.blocked).toBe(false);
  });

  it("combines overlapping zones: any block wins, highest risk, summed delay, all reasons", async () => {
    const zone = (signal: SampleZone["signal"]): SampleZone => ({ ...closure, signal });
    const provider = createStubTransitSignalProvider([
      zone({ blocked: false, riskScore: 0.3, delaySeconds: 60, reasons: ["obra"] }),
      zone({ blocked: true, reasons: ["interdição"] }),
      zone({ blocked: false, riskScore: 0.8, delaySeconds: 240, reasons: ["alagamento"] }),
    ]);

    const signals = await provider.getSignals([crossing], AT);

    expect(signals.get("crossing")).toEqual({
      blocked: true,
      riskScore: 0.8,
      delaySeconds: 300,
      reasons: ["obra", "interdição", "alagamento"],
    });
  });
});
