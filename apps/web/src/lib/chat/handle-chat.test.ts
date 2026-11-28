import { describe, expect, it } from "vitest";
import type { ChatRequest, RankedRoute, RouteRequest } from "@/domain/types";
import { AgentChain, type ChainLink } from "./agent/chain";
import { demoProvider, extractByRules } from "./agent/demo";
import type { AgentProvider } from "./agent/types";
import { handleChatMessage, type ChatDeps } from "./handle-chat";
import type { Extraction } from "./schema";
import { createMemoryChatStore, type ChatStore } from "./store";

const demoOnly: ChainLink[] = [{ provider: demoProvider, timeoutMs: 1000 }];
const msg = (text: string, extra: Partial<ChatRequest> = {}): ChatRequest => ({ channel: "web", userId: "u1", text, ...extra });

function fakeRoute(category: RankedRoute["category"]): RankedRoute {
  return { id: `r-${category}`, category, segments: [], durationSeconds: 1800, fareCents: 470, reasons: ["Rota de teste"] };
}

function deps(overrides: Partial<ChatDeps> = {}): ChatDeps & { planned: RouteRequest[] } {
  const planned: RouteRequest[] = [];
  return {
    store: createMemoryChatStore(),
    links: demoOnly,
    geocodePlace: async () => undefined,
    planRoutes: async (request) => {
      planned.push(request);
      return { routes: [fakeRoute("fastest"), fakeRoute("cheapest"), fakeRoute("safest")], signalSource: "stub", avoidedClosures: [] };
    },
    now: () => new Date("2026-11-28T17:00:00Z"),
    planned,
    ...overrides,
  };
}

describe("handleChatMessage", () => {
  it("returns three ranked routes for a complete request", async () => {
    const d = deps();
    const response = await handleChatMessage(msg("quero ir da Tijuca pra Lapa"), d);
    expect(response.status).toBe("routes");
    expect(response.routes.map((r) => r.category)).toEqual(["fastest", "cheapest", "safest"]);
    expect(response.request?.origin.name).toBe("Tijuca");
    expect(response.request?.destination.name).toBe("Lapa");
    expect(response.request?.departAt).toBe("2026-11-28T14:00:00-03:00");
    expect(response.message).toMatch(/^De Tijuca para Lapa\./);
    expect(response.sources).toEqual({ agent: "demo", signals: "stub" });
  });

  it("routes a trip phrased as 'quando chego' instead of answering arrivals", async () => {
    const d = deps();
    const response = await handleChatMessage(msg("quando chego no Centro saindo de Copacabana?"), d);
    expect(response.status).toBe("routes");
    expect(response.request?.origin.name).toBe("Copacabana");
    expect(response.request?.destination.name).toBe("Centro");
  });

  it("answers arrivals when the question names a bus line, even with a 'de X' in the stop name", async () => {
    const response = await handleChatMessage(msg("quanto falta pro 249 na Paulo de Medeiros?"), deps());
    expect(response.status).toBe("arrivals");
    expect(response.message).toContain("Ponto Paulo de Medeiros");
  });

  it.each([
    ["quanto tempo demora pra chegar no Maracanã saindo da Tijuca", "Maracanã"],
    ["quanto tempo demora pra chegar na Lapa saindo da Tijuca", "Lapa"],
    ["quanto tempo demora pra ir pro Centro saindo da Tijuca", "Centro"],
  ])("drops the movement verb from the destination in '%s'", async (text, destination) => {
    const response = await handleChatMessage(msg(text), deps());
    expect(response.status).toBe("routes");
    expect(response.request?.origin.name).toBe("Tijuca");
    expect(response.request?.destination.name).toBe(destination);
  });

  it.each([
    ["quero ir pra Ilha do Governador saindo da Tijuca", "Tijuca", "Ilha do Governador"],
    ["quero ir pra Barra da Tijuca saindo do Centro", "Centro", "Barra da Tijuca"],
    ["quero ir pro Recreio dos Bandeirantes saindo da Tijuca", "Tijuca", "Recreio"],
    ["quero ir pro Centro saindo do Recreio dos Bandeirantes", "Recreio", "Centro"],
    ["quero ir pro Centro de Copacabana", "Copacabana", "Centro"],
  ])("keeps 'do/da/dos' inside place names in '%s'", async (text, origin, destination) => {
    const response = await handleChatMessage(msg(text), deps());
    expect(response.status).toBe("routes");
    expect(response.request?.origin.name).toBe(origin);
    expect(response.request?.destination.name).toBe(destination);
  });

  it("asks for the origin and remembers the destination for the next message", async () => {
    const d = deps();
    const first = await handleChatMessage(msg("quero ir pra Lapa"), d);
    expect(first.status).toBe("need_origin");
    expect(first.routes).toEqual([]);

    const second = await handleChatMessage(msg("Tijuca"), d);
    expect(second.status).toBe("routes");
    expect(d.planned[0]?.origin.name).toBe("Tijuca");
    expect(d.planned[0]?.destination.name).toBe("Lapa");
  });

  it("uses the shared GPS location as origin", async () => {
    const d = deps();
    const response = await handleChatMessage(msg("quero ir pra Lapa", { location: { lat: -22.92, lng: -43.23 } }), d);
    expect(response.status).toBe("routes");
    expect(d.planned[0]?.origin.location).toEqual({ lat: -22.92, lng: -43.23 });
  });

  it("keeps conversations of different users apart", async () => {
    const d = deps();
    await handleChatMessage(msg("quero ir pra Lapa", { userId: "a" }), d);
    const other = await handleChatMessage(msg("Tijuca", { userId: "b" }), d);
    expect(other.status).not.toBe("routes");
  });

  it("says when a place is unknown", async () => {
    const response = await handleChatMessage(msg("quero ir pra Xyzzylândia"), deps());
    expect(response.status).toBe("not_found");
    expect(response.message).toContain("Xyzzylândia");
  });

  it("accepts a model coordinate inside Rio and drops one outside", async () => {
    const extraction = (lat: number, lng: number): Extraction => ({
      origin: { name: "Rua Inventada 123", lat, lng },
      destination: { name: "Lapa", lat: null, lng: null },
      preferences: [],
    });
    const model = (e: Extraction): ChainLink[] => [
      { provider: { ...demoProvider, name: "gateway", extract: async () => e }, timeoutMs: 1000 },
    ];

    const inside = await handleChatMessage(msg("x"), deps({ links: model(extraction(-22.95, -43.2)) }));
    expect(inside.status).toBe("routes");
    expect(inside.sources.agent).toBe("gateway");

    const outside = await handleChatMessage(msg("x"), deps({ links: model(extraction(-23.55, -46.63)) }));
    expect(outside.status).toBe("not_found");
  });

  it("returns unavailable instead of throwing when routing fails", async () => {
    const d = deps({ planRoutes: async () => Promise.reject(new Error("Redis fora")) });
    const response = await handleChatMessage(msg("da Tijuca pra Lapa"), d);
    expect(response.status).toBe("unavailable");
    expect(response.routes).toEqual([]);
  });

  it("works without memory when the store fails", async () => {
    const broken: ChatStore = {
      getDraft: async () => undefined,
      setDraft: async () => {},
      hit: async () => 1,
    };
    const response = await handleChatMessage(msg("da Tijuca pra Lapa"), deps({ store: broken }));
    expect(response.status).toBe("routes");
  });

  it("strips markup from the model's explanation", async () => {
    const links: ChainLink[] = [
      { provider: { ...demoProvider, name: "gateway", explain: async () => "**Rápida** <script>x</script>[link](http://a)" }, timeoutMs: 1000 },
    ];
    const response = await handleChatMessage(msg("da Tijuca pra Lapa"), deps({ links }));
    expect(response.message).not.toMatch(/[<>*]|http/);
  });

  it("resolves Gentileza locally and falls back to geocodePlace for Porto Carioca", async () => {
    const geocodedQueries: string[] = [];
    const d = deps({
      geocodePlace: async (query) => {
        geocodedQueries.push(query);
        if (query.toLowerCase() === "porto carioca") {
          return { name: "Porto Carioca", location: { lat: -22.8968, lng: -43.2007 } };
        }
        return undefined;
      },
    });
    const response = await handleChatMessage(msg("quero ir do gentileza pro porto carioca"), d);
    expect(response.status).toBe("routes");
    expect(geocodedQueries).toEqual(["porto carioca"]);
    expect(response.request?.origin.name).toBe("Terminal Gentileza");
    expect(response.request?.destination).toEqual({
      name: "Porto Carioca",
      location: { lat: -22.8968, lng: -43.2007 },
    });
    expect(response.message).toContain("OpenStreetMap");
  });

  it("rejects geocoded places outside Rio and falls back cleanly", async () => {
    const outOfRio = { name: "Longe", location: { lat: -23.55, lng: -46.63 } };
    const noCoords = await handleChatMessage(
      msg("quero ir da Tijuca pro Porto Carioca"),
      deps({ geocodePlace: async () => outOfRio }),
    );
    expect(noCoords.status).toBe("not_found");

    const modelLinks: ChainLink[] = [
      {
        provider: {
          ...demoProvider,
          name: "gateway",
          extract: async () => ({
            origin: { name: "Tijuca", lat: null, lng: null },
            destination: { name: "Porto Carioca", lat: -22.8968, lng: -43.2007 },
            preferences: [],
          }),
        },
        timeoutMs: 1000,
      },
    ];
    const withLlmFallback = await handleChatMessage(
      msg("x"),
      deps({ links: modelLinks, geocodePlace: async () => outOfRio }),
    );
    expect(withLlmFallback.status).toBe("routes");
    expect(withLlmFallback.request?.destination).toEqual({
      name: "Porto Carioca",
      location: { lat: -22.8968, lng: -43.2007 },
    });
  });

  it("falls back to LLM coordinates or not_found when geocodePlace returns undefined or rejects", async () => {
    const modelLinks = (lat: number | null, lng: number | null): ChainLink[] => [
      {
        provider: {
          ...demoProvider,
          name: "gateway",
          extract: async () => ({
            origin: { name: "Tijuca", lat: null, lng: null },
            destination: { name: "Lugar Novo", lat, lng },
            preferences: [],
          }),
        },
        timeoutMs: 1000,
      },
    ];

    const logs: string[] = [];
    const fromLlmAfterReject = await handleChatMessage(
      msg("x"),
      deps({
        links: modelLinks(-22.91, -43.2),
        geocodePlace: async () => {
          throw new Error("nominatim down");
        },
        log: (line) => logs.push(line),
      }),
    );
    expect(fromLlmAfterReject.status).toBe("routes");
    expect(fromLlmAfterReject.request?.destination).toEqual({
      name: "Lugar Novo",
      location: { lat: -22.91, lng: -43.2 },
    });
    expect(logs.some((l) => l.includes("geocoding falhou"))).toBe(true);

    const notFoundAfterReject = await handleChatMessage(
      msg("x"),
      deps({
        links: modelLinks(null, null),
        geocodePlace: async () => {
          throw new Error("timeout");
        },
      }),
    );
    expect(notFoundAfterReject.status).toBe("not_found");

    const notFoundAfterMiss = await handleChatMessage(
      msg("x"),
      deps({
        links: modelLinks(null, null),
        geocodePlace: async () => undefined,
      }),
    );
    expect(notFoundAfterMiss.status).toBe("not_found");
  });
});

describe("AgentChain", () => {
  const slow: AgentProvider = {
    name: "bridge",
    extract: (_input, signal) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("timeout")))),
    explain: async () => "ponte",
  };
  const gateway: AgentProvider = { ...demoProvider, name: "gateway", explain: async () => "gateway" };

  it("falls to the next provider when one times out, and skips it for the second step", async () => {
    const chain = new AgentChain([
      { provider: slow, timeoutMs: 20 },
      { provider: gateway, timeoutMs: 1000 },
    ]);
    const extracted = await chain.run("extract", (p, s) => p.extract({ text: "da Tijuca pra Lapa" }, s));
    expect(extracted.source).toBe("gateway");
    const explained = await chain.run("explain", (p, s) => p.explain({} as never, s));
    expect(explained).toEqual({ value: "gateway", source: "gateway" });
  });

  it("ends in the demo when every provider fails", async () => {
    const chain = new AgentChain([{ provider: slow, timeoutMs: 20 }]);
    const extracted = await chain.run("extract", (p, s) => p.extract({ text: "da Tijuca pra Lapa" }, s));
    expect(extracted.source).toBe("demo");
  });
});

describe("extractByRules", () => {
  it.each([
    ["quero ir pra Lapa", null, "Lapa"],
    ["de Copacabana até o Maracanã", "Copacabana", "o Maracanã"],
    ["como chego na UERJ saindo do Méier", "Méier", "UERJ"],
    ["estou na Tijuca", "Tijuca", null],
    ["pra Central saindo de Madureira", "Madureira", "Central"],
  ])("reads %s", (text, origin, destination) => {
    const e = extractByRules({ text });
    expect(e.origin?.name ?? null).toBe(origin);
    if (destination) expect(e.destination?.name).toBe(destination);
  });
});
