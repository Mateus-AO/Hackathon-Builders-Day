import { describe, expect, it } from "vitest";
import type { NewClosure } from "@/domain/types";
import { createMemoryClosureStore } from "./closure-store";
import {
  closureSignal,
  createClosure,
  filterActiveOrUpcoming,
  isActiveAt,
  isExpiredAt,
} from "./closures";
import { createTransitSignalProvider, MODEL_UNAVAILABLE_REASON } from "./index";
import { vehicleSegment } from "./test-segments";

const AT = "2026-11-28T14:00:00-03:00";

// Ipanema, longe de todas as amostras: só a interdição pode afetar o trecho.
const ipanema = vehicleSegment("ipanema", [
  { lat: -22.9845, lng: -43.21 },
  { lat: -22.9845, lng: -43.2 },
]);
// Paralelo, ~1,1 km ao norte.
const lagoa = vehicleSegment("lagoa", [
  { lat: -22.9745, lng: -43.21 },
  { lat: -22.9745, lng: -43.2 },
]);

const visconde: NewClosure = {
  kind: "operator",
  reason: "Rua Visconde de Pirajá fechada por evento",
  modes: ["bus"],
  zone: { center: { lat: -22.9845, lng: -43.205 }, radiusMeters: 150 },
};

async function providerWith(...closures: NewClosure[]) {
  return providerWithEnv({}, ...closures);
}

async function providerWithEnv(env: Record<string, string>, ...closures: NewClosure[]) {
  const store = createMemoryClosureStore();
  for (const closure of closures) await store.add(closure);
  return createTransitSignalProvider(env, store);
}

describe("TransitSignalProvider with closures", () => {
  it("blocks a segment crossing an approved closure, with its reason", async () => {
    const signals = await (await providerWith(visconde)).getSignals([ipanema, lagoa], AT);

    expect(signals.get("ipanema")).toEqual({ blocked: true, reasons: [visconde.reason] });
    expect(signals.get("lagoa")).toEqual({ blocked: false, reasons: [] });
  });

  it("blocks segments touching a closed stop, only for the listed modes", async () => {
    const provider = await providerWith({
      kind: "operator",
      reason: "Ponto lagoa-a desativado",
      modes: ["bus"],
      stopIds: ["lagoa-a", "metro-a"],
    });
    const metro = vehicleSegment("metro", [lagoa.geometry[0]!, lagoa.geometry[1]!], "metro");

    const signals = await provider.getSignals([lagoa, ipanema, metro], AT);

    expect(signals.get("lagoa")?.blocked).toBe(true);
    expect(signals.get("ipanema")?.blocked).toBe(false);
    expect(signals.get("metro")?.blocked).toBe(false);
  });

  it("only applies a closure inside its time window", async () => {
    const provider = await providerWith({
      ...visconde,
      kind: "planned",
      startsAt: "2026-11-28T16:00:00-03:00",
      endsAt: "2026-11-28T19:00:00-03:00",
    });

    const blockedAt = async (at: string) => (await provider.getSignals([ipanema], at)).get("ipanema")?.blocked;

    expect(await blockedAt("2026-11-28T15:59:00-03:00")).toBe(false);
    expect(await blockedAt("2026-11-28T17:00:00-03:00")).toBe(true);
    expect(await blockedAt("2026-11-28T22:00:00Z")).toBe(false); // 19h no Rio: já acabou
  });

  it("keeps closures and drops model delays when the arrival model is down", async () => {
    // Porta 1: conexão recusada na hora.
    const provider = await providerWithEnv({ TRANSIT_SIGNAL_URL: "http://127.0.0.1:1/signals" }, visconde);

    const signals = await provider.getSignals([ipanema, lagoa], AT);

    expect(provider.source).toBe("remote");
    expect(signals.get("ipanema")?.blocked).toBe(true);
    expect(signals.get("ipanema")?.reasons).toContain(visconde.reason);
    expect(signals.get("lagoa")).toEqual({ blocked: false, reasons: [MODEL_UNAVAILABLE_REASON] });
  });
});

describe("closure time-window and expiry helpers", () => {
  const now = "2026-11-28T14:00:00-03:00";

  it("distinguishes active, upcoming, indefinite, and expired closures", () => {
    const indefinite = createClosure(visconde);
    const active = createClosure({
      ...visconde,
      kind: "planned",
      startsAt: "2026-11-28T13:00:00-03:00",
      endsAt: "2026-11-28T15:00:00-03:00",
    });
    const upcoming = createClosure({
      ...visconde,
      kind: "planned",
      startsAt: "2026-11-28T16:00:00-03:00",
      endsAt: "2026-11-28T18:00:00-03:00",
    });
    const expiredPast = createClosure({
      ...visconde,
      kind: "planned",
      startsAt: "2026-11-28T10:00:00-03:00",
      endsAt: "2026-11-28T12:00:00-03:00",
    });
    const expiredExactBoundary = createClosure({
      ...visconde,
      kind: "planned",
      startsAt: "2026-11-28T12:00:00-03:00",
      endsAt: "2026-11-28T17:00:00Z", // 14:00-03:00 exact exclusive boundary
    });

    expect(isActiveAt(indefinite, now)).toBe(true);
    expect(isActiveAt(active, now)).toBe(true);
    expect(isActiveAt(upcoming, now)).toBe(false);
    expect(isActiveAt(expiredPast, now)).toBe(false);
    expect(isActiveAt(expiredExactBoundary, now)).toBe(false);

    expect(isExpiredAt(indefinite, now)).toBe(false);
    expect(isExpiredAt(active, now)).toBe(false);
    expect(isExpiredAt(upcoming, now)).toBe(false);
    expect(isExpiredAt(expiredPast, now)).toBe(true);
    expect(isExpiredAt(expiredExactBoundary, now)).toBe(true);

    const visible = filterActiveOrUpcoming(
      [indefinite, active, upcoming, expiredPast, expiredExactBoundary],
      now,
    );
    expect(visible.map((c) => c.id)).toEqual([indefinite.id, active.id, upcoming.id]);
  });

  it("handles invalid timestamps safely without throwing or falsely blocking", () => {
    const indefinite = createClosure(visconde);
    const badStart = createClosure({ ...visconde, startsAt: "not-a-date" });
    const badEnd = createClosure({ ...visconde, endsAt: "not-a-date" });

    expect(isActiveAt(indefinite, "not-a-date")).toBe(false);
    expect(isActiveAt(badStart, now)).toBe(false);
    expect(isActiveAt(badEnd, now)).toBe(false);
    expect(closureSignal(indefinite, ipanema, "not-a-date")).toBeUndefined();
    expect(closureSignal(badStart, ipanema, now)).toBeUndefined();
    expect(closureSignal(badEnd, ipanema, now)).toBeUndefined();

    expect(isExpiredAt(badEnd, now)).toBe(false);
    expect(isExpiredAt(indefinite, "not-a-date")).toBe(false);
  });
});
