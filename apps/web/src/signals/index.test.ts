import { describe, expect, it } from "vitest";
import { createTransitSignalProvider } from "./index";
import { vehicleSegment } from "./test-segments";

const AT = "2026-11-28T14:00:00-03:00";

// Trecho de ônibus pela Rua do Riachuelo, na Lapa.
const riachuelo = vehicleSegment("riachuelo", [
  { lat: -22.9139, lng: -43.1875 },
  { lat: -22.9139, lng: -43.1825 },
]);
// Ipanema: longe de todas as amostras.
const ipanema = vehicleSegment("ipanema", [
  { lat: -22.9845, lng: -43.21 },
  { lat: -22.9845, lng: -43.2 },
]);

describe("createTransitSignalProvider", () => {
  it("without TRANSIT_SIGNAL_URL serves the Rio samples, marked as simulated", async () => {
    const provider = createTransitSignalProvider({});
    const signals = await provider.getSignals([riachuelo, ipanema], AT);

    expect(provider.source).toBe("stub");
    expect(signals.get("riachuelo")?.blocked).toBe(true);
    expect(signals.get("riachuelo")?.reasons).toEqual([expect.stringMatching(/^Simulado: /)]);
    expect(signals.get("ipanema")).toEqual({ blocked: false, reasons: [] });
  });
});
