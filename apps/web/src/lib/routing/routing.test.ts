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

  it("compacts verbose index timestamps in warning reasons and reports delay suffix at most once", async () => {
    const stub = createStubTransitSignalProvider([
      {
        center: { lat: -22.91, lng: -43.185 },
        radiusMeters: 250,
        modes: ["bus"],
        signal: {
          blocked: false,
          riskScore: 0.45,
          delaySeconds: 180,
          reasons: [
            "ISP-RJ: 10 roubos em coletivo registrados na área da 12ª DP nos 12 meses até 2026-10; índice gerado em 2026-11-28T16:26:59+00:00.",
            "SMTR/Prefeitura do Rio: chegadas observadas (histórico): mediana de 108 s neste trecho.",
          ],
        },
      },
    ]);
    const remote: TransitSignalProvider = { source: "remote", getSignals: stub.getSignals };

    const routes = await planRoutes({ origin, destination, departAt }, { graph, signalProvider: remote });
    const cheapest = routes.find((r) => r.category === "cheapest")!;
    const safest = routes.find((r) => r.category === "safest")!;

    expect(cheapest.reasons.some((r) => r.includes("índice gerado em"))).toBe(false);
    expect(safest.reasons.some((r) => r.includes("índice gerado em"))).toBe(false);
    expect(cheapest.reasons.some((r) => r.startsWith("Atenção: ISP-RJ: 10 roubos em coletivo"))).toBe(true);
    expect(cheapest.reasons.filter((r) => r.includes("previstos"))).toHaveLength(1);
    expect(safest.reasons.some((r) => r.startsWith("Evita: ISP-RJ: 10 roubos em coletivo"))).toBe(true);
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
    }

    // With Express Bus blocked, Metrô L1 becomes the fastest option and reports the detour.
    const fastest = result.routes.find((r) => r.category === "fastest")!;
    const cheapest = result.routes.find((r) => r.category === "cheapest")!;
    const safest = result.routes.find((r) => r.category === "safest")!;
    expect(fastest.segments.some((s) => s.mode === "metro")).toBe(true);
    expect(fastest.reasons).toContain("Desvia de interdição: Simulado: corredor expresso interditado");
    // Cheapest (Bus 100) and safest (Metrô L1) never wanted Express Bus 2000 and must not claim its detour.
    expect(cheapest.reasons.some((r) => r.includes("Desvia de interdição"))).toBe(false);
    expect(safest.reasons.some((r) => r.includes("Desvia de interdição"))).toBe(false);
  });

  it("attributes closure detours only to disrupted categories and never drops reasons after the 2nd", async () => {
    // Coordinates in Ipanema (far from RIO_SAMPLE_ZONES) so only the 3 operator closures apply.
    const multiOrigin = { location: { lat: -22.984, lng: -43.22 }, name: "Origem" };
    const multiDestination = { location: { lat: -22.984, lng: -43.19 }, name: "Destino" };
    const multiCorridorGtfs = {
      stops: [
        "stop_id,stop_name,stop_lat,stop_lon",
        "S_ORIG,Origem,-22.9840,-43.2200",
        "S_B1,Corredor 1,-22.9760,-43.2050",
        "S_B2,Corredor 2,-22.9800,-43.2050",
        "S_B3,Corredor 3,-22.9840,-43.2050",
        "S_METRO,Estação Metrô,-22.9900,-43.2050",
        "S_DEST,Destino,-22.9840,-43.1900",
      ].join("\n"),
      routes: [
        "route_id,agency_id,route_short_name,route_long_name,route_type",
        "R_B1,22002,101,Ônibus 101,700",
        "R_B2,22002,102,Ônibus 102,700",
        "R_B3,22002,103,Ônibus 103,700",
        "R_METRO,METRO,Metrô L1,Linha 1,1",
      ].join("\n"),
      trips: [
        "trip_id,route_id,service_id,direction_id",
        "T_B1,R_B1,S_REG,0",
        "T_B2,R_B2,S_REG,0",
        "T_B3,R_B3,S_REG,0",
        "T_METRO,R_METRO,S_REG,0",
      ].join("\n"),
      stopTimes: [
        "trip_id,stop_sequence,stop_id,arrival_time,departure_time",
        "T_B1,0,S_ORIG,10:00:00,10:00:00",
        "T_B1,1,S_B1,10:02:00,10:02:00",
        "T_B1,2,S_DEST,10:04:00,10:04:00",
        "T_B2,0,S_ORIG,10:00:00,10:00:00",
        "T_B2,1,S_B2,10:03:00,10:03:00",
        "T_B2,2,S_DEST,10:06:00,10:06:00",
        "T_B3,0,S_ORIG,10:00:00,10:00:00",
        "T_B3,1,S_B3,10:04:00,10:04:00",
        "T_B3,2,S_DEST,10:08:00,10:08:00",
        "T_METRO,0,S_ORIG,10:00:00,10:00:00",
        "T_METRO,1,S_METRO,10:06:00,10:06:00",
        "T_METRO,2,S_DEST,10:12:00,10:12:00",
      ].join("\n"),
      frequencies: [
        "trip_id,start_time,end_time,headway_secs",
        "T_B1,06:00:00,22:00:00,240",
        "T_B2,06:00:00,22:00:00,240",
        "T_B3,06:00:00,22:00:00,240",
        "T_METRO,06:00:00,22:00:00,240",
      ].join("\n"),
      fareAttributes: [
        "fare_id,price,currency_type",
        "F_B1,16.00,BRL",
        "F_B2,15.00,BRL",
        "F_B3,14.00,BRL",
        "F_METRO,7.50,BRL",
      ].join("\n"),
      fareRules: [
        "fare_id,route_id",
        "F_B1,R_B1",
        "F_B2,R_B2",
        "F_B3,R_B3",
        "F_METRO,R_METRO",
      ].join("\n"),
    };

    const multiGraph = loadTransitGraph(buildDatasetFromGtfs(multiCorridorGtfs, "multi-closure-test"), {
      transferRadiusMeters: 50,
    });
    const store = createMemoryClosureStore();
    await store.add({ kind: "operator", reason: "Interdição corredor 1", modes: ["bus"], stopIds: ["S_B1"] });
    await store.add({ kind: "operator", reason: "Interdição corredor 2", modes: ["bus"], stopIds: ["S_B2"] });
    await store.add({ kind: "operator", reason: "Interdição corredor 3", modes: ["bus"], stopIds: ["S_B3"] });

    const result = await planRoutesDetailed(
      { origin: multiOrigin, destination: multiDestination, departAt },
      { graph: multiGraph, signalProvider: createTransitSignalProvider({}, store) },
    );

    const fastest = result.routes.find((r) => r.category === "fastest")!;
    const cheapest = result.routes.find((r) => r.category === "cheapest")!;
    const safest = result.routes.find((r) => r.category === "safest")!;

    // Fastest tried corridors 1 -> 2 -> 3 across iterations before falling back to Metrô L1; all 3 reasons must appear.
    expect(fastest.segments.some((s) => s.mode === "metro")).toBe(true);
    expect(fastest.reasons).toContain("Desvia de interdição: Interdição corredor 1");
    expect(fastest.reasons).toContain("Desvia de interdição: Interdição corredor 2");
    expect(fastest.reasons).toContain("Desvia de interdição: Interdição corredor 3");

    // Cheapest and safest always chose Metrô L1 directly and must not falsely report bus corridor detours.
    expect(cheapest.reasons.some((r) => r.includes("Desvia de interdição"))).toBe(false);
    expect(safest.reasons.some((r) => r.includes("Desvia de interdição"))).toBe(false);

    // Map metadata still keeps all discovered avoided closures across the request.
    const allClosureReasons = new Set(result.avoidedClosures.flatMap((c) => c.reasons));
    expect(allClosureReasons).toEqual(
      new Set(["Interdição corredor 1", "Interdição corredor 2", "Interdição corredor 3"]),
    );
  });

  it("repeats the same route id when one route wins multiple categories and isolates detour reasons per category", async () => {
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

    const safest = routes.find((r) => r.category === "safest")!;
    const fastest = routes.find((r) => r.category === "fastest")!;
    const cheapest = routes.find((r) => r.category === "cheapest")!;

    expect(fastest.reasons).toContain("Desvia de interdição: Simulado: bloqueio A");
    expect(fastest.reasons).not.toContain("Desvia de interdição: Simulado: bloqueio B");
    expect(cheapest.reasons).toContain("Desvia de interdição: Simulado: bloqueio B");
    expect(cheapest.reasons).not.toContain("Desvia de interdição: Simulado: bloqueio A");
    expect(safest.reasons.some((r) => r.includes("Desvia de interdição"))).toBe(false);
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
    }
    const fastestDuring = during.routes.find((r) => r.category === "fastest")!;
    const cheapestDuring = during.routes.find((r) => r.category === "cheapest")!;
    const safestDuring = during.routes.find((r) => r.category === "safest")!;
    expect(fastestDuring.reasons).toContain(`Desvia de interdição: ${reason}`);
    expect(cheapestDuring.reasons.some((r) => r.includes("Desvia de interdição"))).toBe(false);
    expect(safestDuring.reasons.some((r) => r.includes("Desvia de interdição"))).toBe(false);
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

describe("predicted arrivals in the boarding wait", () => {
  const gtfs = {
    stops: [
      "stop_id,stop_name,stop_lat,stop_lon",
      "A,Ponto A,-22.9100,-43.2000",
      "B,Ponto B,-22.9100,-43.1700",
    ].join("\n"),
    routes: [
      "route_id,agency_id,route_short_name,route_long_name,route_type",
      "R_FAST,22002,111,Direto,700",
      "R_SLOW,22002,222,Parador,700",
    ].join("\n"),
    trips: ["trip_id,route_id,service_id,direction_id", "T_FAST,R_FAST,S_REG,0", "T_SLOW,R_SLOW,S_REG,0"].join("\n"),
    stopTimes: [
      "trip_id,stop_sequence,stop_id,arrival_time,departure_time",
      "T_FAST,0,A,10:00:00,10:00:00",
      "T_FAST,1,B,10:06:00,10:06:00",
      "T_SLOW,0,A,10:00:00,10:00:00",
      "T_SLOW,1,B,10:20:00,10:20:00",
    ].join("\n"),
    frequencies: [
      "trip_id,start_time,end_time,headway_secs",
      "T_FAST,06:00:00,22:00:00,600",
      "T_SLOW,06:00:00,22:00:00,600",
    ].join("\n"),
    fareAttributes: ["fare_id,price,currency_type", "F_BUS,5.00,BRL"].join("\n"),
    fareRules: ["fare_id,route_id", "F_BUS,R_FAST", "F_BUS,R_SLOW"].join("\n"),
  };
  const graph = loadTransitGraph(buildDatasetFromGtfs(gtfs, "arrivals-test"));
  const request = {
    origin: { location: { lat: -22.91, lng: -43.2 }, name: "A" },
    destination: { location: { lat: -22.91, lng: -43.17 }, name: "B" },
    departAt: "2026-11-28T14:00:00-03:00",
  };
  const signalProvider = createStubTransitSignalProvider([]);
  const lines = (route: { segments: RouteSegment[] }) =>
    route.segments.flatMap((s) => (s.mode === "walk" ? [] : [s.line]));

  it("prefers the slower bus that arrives in 10 min over the faster one that arrives in 1 h", async () => {
    const arrivals = (stopId: string, line: string) =>
      stopId === "A" ? ({ "111": [3600], "222": [600] } as Record<string, number[]>)[line] : undefined;
    const { routes } = await planRoutesDetailed(request, { graph, signalProvider, arrivals });
    const fastest = routes.find((r) => r.category === "fastest")!;
    expect(lines(fastest)).toEqual(["222"]);
    expect(fastest.durationSeconds).toBe(600 + 1200);
    expect(fastest.reasons.join(" ")).toContain("Próximo 222 passa em 10 min");
  });

  it("falls back to half the GTFS headway when the model has no prediction", async () => {
    const { routes } = await planRoutesDetailed(request, { graph, signalProvider, arrivals: () => undefined });
    const fastest = routes.find((r) => r.category === "fastest")!;
    expect(lines(fastest)).toEqual(["111"]);
    expect(fastest.reasons.join(" ")).not.toContain("Próximo");
  });
});
