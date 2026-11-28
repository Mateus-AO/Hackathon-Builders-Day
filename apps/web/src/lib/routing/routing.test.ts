import { describe, expect, it, vi } from "vitest";
import type { RouteSegment, TransitSignal, TransitSignalProvider } from "@/domain/types";
import {
  createMemoryClosureStore,
  createStubTransitSignalProvider,
  createTransitSignalProvider,
} from "@/signals";
import {
  buildDatasetFromGtfs,
  getDefaultRioGraph,
  loadTransitGraph,
  planRoutes,
  planRoutesDetailed,
} from "./index";

const SYNTHETIC_GTFS = {
  stops: [
    "stop_id,stop_name,stop_lat,stop_lon",
    "S_ORIG,Ponto Origem,-22.9100,-43.2000",
    "S_BUS_MID,Parada Risco,-22.9100,-43.1850",
    "S_METRO_MID,Estação Metrô,-22.9150,-43.1850",
    "S_EXEC_MID,Parada Expresso,-22.9050,-43.1850",
    "S_DEST,Ponto Destino,-22.9100,-43.1700",
  ].join("\n"),
  routes: [
    "route_id,agency_id,route_short_name,route_long_name,route_type",
    "R_BUS,22002,100,Ônibus Regular,700",
    "R_EXEC,22002,2000,Ônibus Executivo,200",
    "R_METRO,METRO,Metrô L1,Linha 1,1",
  ].join("\n"),
  trips: [
    "trip_id,route_id,service_id,direction_id",
    "T_BUS,R_BUS,S_REG,0",
    "T_EXEC,R_EXEC,S_REG,0",
    "T_METRO,R_METRO,S_REG,0",
  ].join("\n"),
  stopTimes: [
    "trip_id,stop_sequence,stop_id,arrival_time,departure_time",
    "T_BUS,0,S_ORIG,10:00:00,10:00:00",
    "T_BUS,1,S_BUS_MID,10:08:00,10:08:00",
    "T_BUS,2,S_DEST,10:16:00,10:16:00",
    "T_EXEC,0,S_ORIG,10:00:00,10:00:00",
    "T_EXEC,1,S_EXEC_MID,10:03:00,10:03:00",
    "T_EXEC,2,S_DEST,10:06:00,10:06:00",
    "T_METRO,0,S_ORIG,10:00:00,10:00:00",
    "T_METRO,1,S_METRO_MID,10:05:00,10:05:00",
    "T_METRO,2,S_DEST,10:10:00,10:10:00",
  ].join("\n"),
  frequencies: [
    "trip_id,start_time,end_time,headway_secs",
    "T_BUS,06:00:00,22:00:00,600",
    "T_EXEC,06:00:00,22:00:00,240",
    "T_METRO,06:00:00,22:00:00,240",
  ].join("\n"),
  fareAttributes: [
    "fare_id,price,currency_type",
    "F_BUS,5.00,BRL",
    "F_EXEC,16.60,BRL",
    "F_METRO,7.50,BRL",
  ].join("\n"),
  fareRules: [
    "fare_id,route_id",
    "F_BUS,R_BUS",
    "F_EXEC,R_EXEC",
    "F_METRO,R_METRO",
  ].join("\n"),
};

describe("GTFS parser and synthetic multi-criteria routing", () => {
  const dataset = buildDatasetFromGtfs(SYNTHETIC_GTFS, "synthetic-test");
  const graph = loadTransitGraph(dataset, { transferRadiusMeters: 50 });

  const origin = { location: { lat: -22.91, lng: -43.2 }, name: "Origem" };
  const destination = { location: { lat: -22.91, lng: -43.17 }, name: "Destino" };
  const departAt = "2026-11-28T14:00:00-03:00";

  it("ranks fastest, cheapest, and safest distinctly when trade-offs exist", async () => {
    const provider = createStubTransitSignalProvider([
      {
        center: { lat: -22.91, lng: -43.185 },
        radiusMeters: 250,
        modes: ["bus"],
        signal: {
          blocked: false,
          riskScore: 0.85,
          delaySeconds: 300,
          reasons: ["Simulado: alagamento na Parada Risco"],
        },
      },
    ]);

    const routes = await planRoutes(
      { origin, destination, departAt },
      { graph, signalProvider: provider },
    );

    expect(routes).toHaveLength(3);
    const fastest = routes.find((r) => r.category === "fastest")!;
    const cheapest = routes.find((r) => r.category === "cheapest")!;
    const safest = routes.find((r) => r.category === "safest")!;

    expect(fastest.segments.some((s) => s.mode === "bus" && s.line === "2000")).toBe(true);
    expect(cheapest.segments.some((s) => s.mode === "bus" && s.line === "100")).toBe(true);
    expect(cheapest.fareCents).toBe(500);
    expect(safest.segments.some((s) => s.mode === "metro")).toBe(true);
    expect(safest.reasons.some((r) => r.includes("alagamento"))).toBe(true);
  });

  it("labels the safest route's risk as simulated only when signals are sample data", async () => {
    // Todo trajeto chega ao destino por esta zona: a rota mais segura ainda tem risco.
    const stub = createStubTransitSignalProvider([
      {
        center: { lat: -22.91, lng: -43.17 },
        radiusMeters: 300,
        modes: ["bus", "metro"],
        signal: { blocked: false, riskScore: 0.4, reasons: ["Simulado: tumulto perto do destino"] },
      },
    ]);
    const remote: TransitSignalProvider = { source: "remote", getSignals: stub.getSignals };
    const safestReason = async (signalProvider: TransitSignalProvider) =>
      (await planRoutes({ origin, destination, departAt }, { graph, signalProvider })).find(
        (r) => r.category === "safest",
      )!.reasons[0];

    expect(await safestReason(stub)).toContain("menor exposição a risco (40%, simulado)");
    expect(await safestReason(remote)).toContain("menor exposição a risco (40%)");
  });

  it("prunes blocked segments and forces the engine to route around closures", async () => {
    const provider = createStubTransitSignalProvider([
      {
        center: { lat: -22.905, lng: -43.185 }, // Blocks Express Bus 2000
        radiusMeters: 250,
        modes: ["bus"],
        signal: {
          blocked: true,
          reasons: ["Simulado: corredor expresso interditado"],
        },
      },
    ]);

    const result = await planRoutesDetailed(
      { origin, destination, departAt },
      { graph, signalProvider: provider },
    );

    expect(result.routes).toHaveLength(3);
    expect(result.avoidedClosures.length).toBeGreaterThan(0);
    expect(result.avoidedClosures[0]?.reasons).toContain("Simulado: corredor expresso interditado");

    // No returned route may use the blocked Express Bus 2000.
    for (const route of result.routes) {
      expect(route.segments.some((s) => s.mode === "bus" && s.line === "2000")).toBe(false);
      expect(route.reasons.some((r) => r.includes("Desvia de interdição"))).toBe(true);
    }

    // With Express Bus blocked, Metrô L1 becomes the fastest option.
    const fastest = result.routes.find((r) => r.category === "fastest")!;
    expect(fastest.segments.some((s) => s.mode === "metro")).toBe(true);
  });

  it("repeats the same route id when one route wins multiple categories", async () => {
    const provider = createStubTransitSignalProvider([
      {
        center: { lat: -22.905, lng: -43.185 },
        radiusMeters: 250,
        modes: ["bus"],
        signal: { blocked: true, reasons: ["Simulado: bloqueio A"] },
      },
      {
        center: { lat: -22.91, lng: -43.185 },
        radiusMeters: 250,
        modes: ["bus"],
        signal: { blocked: true, reasons: ["Simulado: bloqueio B"] },
      },
    ]);

    const routes = await planRoutes(
      { origin, destination, departAt, preferences: ["safest", "fastest"] },
      { graph, signalProvider: provider },
    );

    expect(routes.map((r) => r.category)).toEqual(["safest", "fastest", "cheapest"]);
    expect(new Set(routes.map((r) => r.id)).size).toBe(1);
    expect(routes[0]?.segments.some((s) => s.mode === "metro")).toBe(true);
  });
});

describe("Gestor Público closure approval reroutes the next request", () => {
  const dataset = buildDatasetFromGtfs(SYNTHETIC_GTFS, "synthetic-test");
  const graph = loadTransitGraph(dataset, { transferRadiusMeters: 50 });
  const request = {
    origin: { location: { lat: -22.91, lng: -43.2 }, name: "Origem" },
    destination: { location: { lat: -22.91, lng: -43.17 }, name: "Destino" },
    departAt: "2026-11-28T14:00:00-03:00",
  };
  const reason = "Parada Expresso fechada pela CET-Rio";
  const touchesExpressStop = (segment: RouteSegment) =>
    segment.mode !== "walk" && (segment.from.stopId === "S_EXEC_MID" || segment.to.stopId === "S_EXEC_MID");
  const fastestLines = (routes: readonly { category: string; segments: RouteSegment[] }[]) =>
    routes
      .find((route) => route.category === "fastest")!
      .segments.flatMap((segment) => (segment.mode === "walk" ? [] : [segment.line]));

  it("avoids the closed stop right after approval and goes back once the closure is removed", async () => {
    const store = createMemoryClosureStore();
    const signalProvider = createTransitSignalProvider({}, store);

    const before = await planRoutesDetailed(request, { graph, signalProvider });
    expect(fastestLines(before.routes)).toEqual(["2000", "2000"]);
    expect(before.avoidedClosures).toEqual([]);

    const closure = await store.add({ kind: "operator", reason, modes: ["bus"], stopIds: ["S_EXEC_MID"] });
    const during = await planRoutesDetailed(request, { graph, signalProvider });

    expect(during.routes).toHaveLength(3);
    expect(during.avoidedClosures.length).toBeGreaterThan(0);
    expect(during.avoidedClosures.every((avoided) => avoided.reasons.includes(reason))).toBe(true);
    for (const route of during.routes) {
      expect(route.segments.some(touchesExpressStop)).toBe(false);
      expect(route.reasons).toContain(`Desvia de interdição: ${reason}`);
    }
    expect(fastestLines(during.routes)).toEqual(["Metrô L1", "Metrô L1"]);

    expect(await store.remove(closure.id)).toBe(true);
    const after = await planRoutesDetailed(request, { graph, signalProvider });
    expect(fastestLines(after.routes)).toEqual(["2000", "2000"]);
    expect(after.avoidedClosures).toEqual([]);
  });
});

describe("Rio de Janeiro Prefeitura GTFS + Metrô + VLT graph integration", () => {
  it("loads the full Rio multi-modal graph and plans routes under 2s with batched signal queries", async () => {
    const graph = getDefaultRioGraph();
    expect(graph.stops.length).toBeGreaterThan(7000);

    const baseProvider = createTransitSignalProvider({});
    const getSignalsSpy = vi.fn(
      (segments: readonly RouteSegment[], at: string): Promise<ReadonlyMap<string, TransitSignal>> =>
        baseProvider.getSignals(segments, at),
    );
    const instrumentedProvider: TransitSignalProvider = {
      source: baseProvider.source,
      getSignals: getSignalsSpy,
    };

    const startedAt = performance.now();
    const result = await planRoutesDetailed(
      {
        origin: { location: { lat: -22.924, lng: -43.2323 }, name: "Praça Saens Peña (Tijuca)" },
        destination: { location: { lat: -22.9112, lng: -43.1753 }, name: "Cinelândia (Centro)" },
        departAt: "2026-11-28T11:10:00-03:00",
      },
      { graph, signalProvider: instrumentedProvider },
    );
    const elapsedMs = performance.now() - startedAt;

    expect(elapsedMs).toBeLessThan(2000);
    expect(result.signalSource).toBe("stub");
    expect(result.routes).toHaveLength(3);

    // Must batch segment queries (at most 4 iterations, never 1 call per edge).
    expect(getSignalsSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(getSignalsSpy.mock.calls.length).toBeLessThanOrEqual(4);

    for (const route of result.routes) {
      expect(route.segments.length).toBeGreaterThan(0);
      expect(route.durationSeconds).toBeGreaterThan(0);
      expect(route.reasons.length).toBeGreaterThan(0);
      for (const seg of route.segments) {
        expect(seg.geometry.length).toBeGreaterThanOrEqual(2);
      }
      // Verify no returned segment is blocked under the active signal provider.
      const checkSignals = await baseProvider.getSignals(route.segments, "2026-11-28T11:10:00-03:00");
      for (const seg of route.segments) {
        expect(checkSignals.get(seg.id)?.blocked).toBe(false);
      }
    }
  });

  it("routes around Rio stub closures (Lapa / Presidente Vargas) on a Centro corridor trip", async () => {
    const graph = getDefaultRioGraph();
    const provider = createTransitSignalProvider({});

    const startedAt = performance.now();
    const result = await planRoutesDetailed(
      {
        origin: { location: { lat: -22.9039, lng: -43.1916 }, name: "Central do Brasil" },
        destination: { location: { lat: -22.9113, lng: -43.167 }, name: "Aeroporto Santos Dumont" },
        departAt: "2026-11-28T11:10:00-03:00",
      },
      { graph, signalProvider: provider },
    );
    const elapsedMs = performance.now() - startedAt;

    expect(elapsedMs).toBeLessThan(2000);
    expect(result.routes).toHaveLength(3);

    for (const route of result.routes) {
      const checkSignals = await provider.getSignals(route.segments, "2026-11-28T11:10:00-03:00");
      for (const seg of route.segments) {
        expect(checkSignals.get(seg.id)?.blocked).toBe(false);
      }
    }
  });
});
