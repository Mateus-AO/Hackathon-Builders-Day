import { describe, expect, it } from "vitest";
import type { RankedRoute, RouteRequest } from "@/domain/types";
import { distanceMeters, getDefaultRioGraph, type RoutingResult } from "@/lib/routing";
import { createBasicPassengerAgent } from "./basic-agent";
import { RIO_PLACES, resolvePlace } from "./places";

const COPACABANA = { lat: -22.967, lng: -43.187 };
const MARACANA = { lat: -22.911, lng: -43.231 };

function fakeRoute(): RankedRoute {
  return { id: "r1", segments: [], durationSeconds: 1800, fareCents: 470, category: "fastest", reasons: [] };
}

/** A fake planner that records every request and answers with one route. */
function recordingPlanner(result: Partial<RoutingResult> = {}) {
  const requests: RouteRequest[] = [];
  const plan = async (req: RouteRequest): Promise<RoutingResult> => {
    requests.push(req);
    return { routes: [fakeRoute()], signalSource: "stub", avoidedClosures: [], ...result };
  };
  return { plan, requests };
}

function expectNear(actual: { lat: number; lng: number }, expected: { lat: number; lng: number }) {
  expect(distanceMeters(actual, expected)).toBeLessThan(1500);
}

describe("basic passenger agent: full trip requests", () => {
  it("plans 'de Copacabana para o Maracanã'", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    const turn = await agent({ conversationId: "c1", text: "de Copacabana para o Maracanã" });

    expect(requests).toHaveLength(1);
    expect(turn.request?.origin.name).toBe("Copacabana");
    expect(turn.request?.destination.name).toBe("Estádio do Maracanã");
    expectNear(turn.request!.origin.location, COPACABANA);
    expectNear(turn.request!.destination.location, MARACANA);
    expect(turn.result?.routes).toHaveLength(1);
    expect(turn.message).toContain("Copacabana");
  });

  it.each([
    ["quero ir de copa pro maraca", "Copacabana", "Estádio do Maracanã"],
    ["saindo da Tijuca até a Barra", "Tijuca", "Barra da Tijuca"],
    ["do Leblon ao Centro", "Leblon", "Centro"],
    ["Botafogo -> Lapa", "Botafogo", "Lapa"],
    ["como chego no Maracanã saindo de Ipanema", "Ipanema", "Estádio do Maracanã"],
    ["Oi! Como faço pra ir da Praça da Bandeira para a Central do Brasil?", "Praça da Bandeira", "Central do Brasil"],
    ["da barra da tijuca pra praia de copacabana", "Barra da Tijuca", "Copacabana"],
    ["estou na Lapa, quero ir pra Ipanema", "Lapa", "Ipanema"],
    ["de metrô siqueira campos para estação cardeal arcoverde", "Metrô Siqueira Campos", "Metrô Cardeal Arcoverde"],
  ])("extracts origin and destination from %j", async (text, origin, destination) => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    await agent({ conversationId: "c1", text });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.origin.name).toBe(origin);
    expect(requests[0]?.destination.name).toBe(destination);
  });

  it.each([
    ["de copa pro maraca, o mais barato", ["cheapest"]],
    ["quero o caminho mais rápido de Copacabana para o Maracanã", ["fastest"]],
    ["de Copacabana pro Maracanã rapidinho", ["fastest"]],
    ["de Copacabana para o Maracanã, uma rota segura e barata", ["safest", "cheapest"]],
  ])("reads preferences from %j in the order they were said", async (text, preferences) => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    await agent({ conversationId: "c1", text });

    expect(requests[0]?.preferences).toEqual(preferences);
    expect(requests[0]?.destination.name).toBe("Estádio do Maracanã");
  });

  it("sends no preferences when none were asked", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    await agent({ conversationId: "c1", text: "de Copacabana para o Maracanã" });

    expect(requests[0]?.preferences).toBeUndefined();
  });
});

describe("basic passenger agent: help and unknown places", () => {
  it.each(["oi", "Olá!", "ajuda", "menu", "blablabla qualquer coisa"])("answers %j with how to ask", async (text) => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    const turn = await agent({ conversationId: "c1", text });

    expect(requests).toHaveLength(0);
    expect(turn.request).toBeUndefined();
    expect(turn.message).toContain("de Copacabana para o Maracanã");
    expect(turn.message).toContain("📍");
  });

  it("says which place it did not recognize", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    const turn = await agent({ conversationId: "c1", text: "de Xablaulândia para o Maracanã" });

    expect(requests).toHaveLength(0);
    expect(turn.request).toBeUndefined();
    expect(turn.message).toContain('"Xablaulândia"');
    expect(turn.message).toMatch(/bairro, estação ou ponto conhecido/);
  });

  it("says which destination it did not recognize", async () => {
    const agent = createBasicPassengerAgent({ plan: recordingPlanner().plan });

    const turn = await agent({ conversationId: "c1", text: "quero ir pra Nárnia" });

    expect(turn.message).toContain('"Nárnia"');
  });
});

describe("basic passenger agent: asking for the origin", () => {
  it.each(["quero ir pra Lapa", "como chego no Maracanã?", "Maracanã"])(
    "asks where the passenger leaves from for %j",
    async (text) => {
      const { plan, requests } = recordingPlanner();
      const agent = createBasicPassengerAgent({ plan });

      const turn = await agent({ conversationId: "c1", text });

      expect(requests).toHaveLength(0);
      expect(turn.request).toBeUndefined();
      expect(turn.message).toContain("De onde você vai sair?");
      expect(turn.message).toContain("📍");
    },
  );

  it("uses a shared location sent in the next turn as the origin", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    await agent({ conversationId: "c1", text: "quero ir pra Lapa" });
    const turn = await agent({ conversationId: "c1", location: COPACABANA });

    expect(requests).toHaveLength(1);
    expect(turn.request?.origin).toEqual({ name: "Sua localização", location: COPACABANA });
    expect(turn.request?.destination.name).toBe("Lapa");
  });

  it("uses a place named in the next turn as the origin", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    await agent({ conversationId: "c1", text: "como chego no Maracanã?" });
    await agent({ conversationId: "c1", text: "Saindo de Copacabana" });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.origin.name).toBe("Copacabana");
    expect(requests[0]?.destination.name).toBe("Estádio do Maracanã");
  });

  it("keeps the preference asked together with the destination", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    await agent({ conversationId: "c1", text: "quero ir pra Lapa pelo caminho mais seguro" });
    await agent({ conversationId: "c1", text: "Botafogo" });

    expect(requests[0]?.preferences).toEqual(["safest"]);
    expect(requests[0]?.origin.name).toBe("Botafogo");
  });

  it("uses a location sent with a destination-only text as the origin", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    const turn = await agent({ conversationId: "c1", text: "pra Lapa", location: COPACABANA });

    expect(requests).toHaveLength(1);
    expect(turn.request?.origin.name).toBe("Sua localização");
    expect(turn.request?.destination.name).toBe("Lapa");
  });

  it("asks for the destination when only a location arrives, then plans from it", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    const first = await agent({ conversationId: "c1", location: COPACABANA });
    await agent({ conversationId: "c1", text: "Maracanã" });

    expect(first.message).toContain("Para onde você quer ir?");
    expect(requests[0]?.origin.name).toBe("Sua localização");
    expect(requests[0]?.destination.name).toBe("Estádio do Maracanã");
  });

  it("lets a full request override a pending destination", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    await agent({ conversationId: "c1", text: "quero ir pra Lapa" });
    await agent({ conversationId: "c1", text: "do Leblon ao Centro" });

    expect(requests[0]?.origin.name).toBe("Leblon");
    expect(requests[0]?.destination.name).toBe("Centro");
  });

  it("forgets the destination after planning", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    await agent({ conversationId: "c1", text: "quero ir pra Lapa" });
    await agent({ conversationId: "c1", text: "Botafogo" });
    const turn = await agent({ conversationId: "c1", text: "Ipanema" });

    expect(requests).toHaveLength(1);
    expect(turn.message).toContain("De onde você vai sair?");
  });

  it("keeps conversations apart", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    await agent({ conversationId: "ana", text: "quero ir pra Lapa" });
    const turn = await agent({ conversationId: "bia", text: "Botafogo" });

    expect(requests).toHaveLength(0);
    expect(turn.message).toContain("De onde você vai sair?");
  });

  it("forgets the pending destination after the memory TTL", async () => {
    let clock = new Date("2026-11-28T13:00:00Z");
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan, now: () => clock, memoryTtlMs: 15 * 60 * 1000 });

    await agent({ conversationId: "c1", text: "quero ir pra Lapa" });
    clock = new Date("2026-11-28T13:16:00Z");
    const turn = await agent({ conversationId: "c1", location: COPACABANA });

    expect(requests).toHaveLength(0);
    expect(turn.message).toContain("Para onde você quer ir?");
  });

  it("still remembers the destination inside the TTL", async () => {
    let clock = new Date("2026-11-28T13:00:00Z");
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan, now: () => clock, memoryTtlMs: 15 * 60 * 1000 });

    await agent({ conversationId: "c1", text: "quero ir pra Lapa" });
    clock = new Date("2026-11-28T13:14:00Z");
    await agent({ conversationId: "c1", location: COPACABANA });

    expect(requests[0]?.destination.name).toBe("Lapa");
  });

  it("answers help while a destination is pending", async () => {
    const agent = createBasicPassengerAgent({ plan: recordingPlanner().plan });

    await agent({ conversationId: "c1", text: "quero ir pra Lapa" });
    const turn = await agent({ conversationId: "c1", text: "ajuda" });

    expect(turn.message).toContain("de Copacabana para o Maracanã");
  });

  it("says it did not recognize an origin typed after the question", async () => {
    const agent = createBasicPassengerAgent({ plan: recordingPlanner().plan });

    await agent({ conversationId: "c1", text: "quero ir pra Lapa" });
    const turn = await agent({ conversationId: "c1", text: "Xablaulândia" });

    expect(turn.message).toContain('"Xablaulândia"');
  });
});

describe("basic passenger agent: planning", () => {
  it("departs at the time given by the channel", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    await agent({ conversationId: "c1", text: "de Copacabana para o Maracanã", at: "2026-11-28T18:30:00-03:00" });

    expect(requests[0]?.departAt).toBe("2026-11-28T18:30:00-03:00");
  });

  it("departs now, in Rio time, when the channel gives no time", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan, now: () => new Date("2026-11-28T13:05:09.123Z") });

    await agent({ conversationId: "c1", text: "de Copacabana para o Maracanã" });

    expect(requests[0]?.departAt).toBe("2026-11-28T10:05:09-03:00");
  });

  it("summarizes how many distinct options it found", async () => {
    const routes: RankedRoute[] = [
      { ...fakeRoute(), id: "a", category: "fastest" },
      { ...fakeRoute(), id: "b", category: "cheapest" },
      { ...fakeRoute(), id: "c", category: "safest" },
    ];
    const agent = createBasicPassengerAgent({ plan: recordingPlanner({ routes }).plan });

    const turn = await agent({ conversationId: "c1", text: "de Copacabana para o Maracanã" });

    expect(turn.message).toBe("Encontrei 3 opções de Copacabana até Estádio do Maracanã.");
  });

  it("says no route was found when the planner returns none", async () => {
    const agent = createBasicPassengerAgent({ plan: recordingPlanner({ routes: [] }).plan });

    const turn = await agent({ conversationId: "c1", text: "de Copacabana para o Maracanã" });

    expect(turn.message).toMatch(/Não encontrei rota/);
    expect(turn.message).toContain("Copacabana");
    expect(turn.message).toContain("Estádio do Maracanã");
    expect(turn.result?.routes).toEqual([]);
  });

  it("answers with a friendly message when the planner fails", async () => {
    const agent = createBasicPassengerAgent({
      plan: async () => {
        throw new Error("graph exploded");
      },
    });

    const turn = await agent({ conversationId: "c1", text: "de Copacabana para o Maracanã" });

    expect(turn.message).toMatch(/problema para calcular a rota/);
    expect(turn.result).toBeUndefined();
  });

  it("keeps the pending destination when the planner fails, so a retry works", async () => {
    let fail = true;
    const { plan: recordingPlan, requests } = recordingPlanner();
    const plan = async (req: RouteRequest) => {
      if (fail) throw new Error("timeout");
      return recordingPlan(req);
    };
    const agent = createBasicPassengerAgent({ plan });

    await agent({ conversationId: "c1", text: "quero ir pra Lapa" });
    await agent({ conversationId: "c1", text: "Botafogo" });
    fail = false;
    await agent({ conversationId: "c1", text: "Botafogo" });

    expect(requests[0]?.destination.name).toBe("Lapa");
  });

  it("does not plan when origin and destination are the same place", async () => {
    const { plan, requests } = recordingPlanner();
    const agent = createBasicPassengerAgent({ plan });

    const turn = await agent({ conversationId: "c1", text: "de copa para Copacabana" });

    expect(requests).toHaveLength(0);
    expect(turn.message).toContain("mesmo lugar");
  });

  it("plans Copacabana to Maracanã on the real Rio graph", { timeout: 30_000 }, async () => {
    const agent = createBasicPassengerAgent();

    const turn = await agent({
      conversationId: "real",
      text: "de Copacabana para o Maracanã",
      at: "2026-11-28T10:00:00-03:00",
    });

    expect(turn.result?.routes.length).toBeGreaterThanOrEqual(1);
    for (const route of turn.result!.routes) {
      expect(["fastest", "cheapest", "safest"]).toContain(route.category);
    }
    expect(turn.message).toMatch(/^Encontrei \d op/);
  });
});

describe("Rio gazetteer", () => {
  it("places every curated place within 800 m of a transit stop", () => {
    const graph = getDefaultRioGraph();
    const farFromTransit = RIO_PLACES.filter(
      (place) => graph.spatialIndex.findNearby({ lat: place.lat, lng: place.lng }, 800, 1).length === 0,
    ).map((place) => place.name);

    expect(farFromTransit).toEqual([]);
  });

  it.each([
    ["estação Cardeal Arcoverde", "Metrô Cardeal Arcoverde"],
    ["metrô siqueira campos", "Metrô Siqueira Campos"],
    ["siqueira campos", "Metrô Siqueira Campos"],
    ["VLT Parada dos Museus", "VLT Parada dos Museus"],
    ["o Maracanã", "Estádio do Maracanã"],
    ["a praia de Ipanema", "Ipanema"],
    ["Pão de Açúcar", "Urca / Pão de Açúcar"],
  ])("resolves %j", (text, name) => {
    expect(resolvePlace(text)?.name).toBe(name);
  });

  it.each(["Rua Visconde de Pirajá 550", "posto de saúde", "quinta-feira"])(
    "does not guess a place from %j",
    (text) => {
      expect(resolvePlace(text)).toBeUndefined();
    },
  );
});
