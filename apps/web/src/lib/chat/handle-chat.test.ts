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
