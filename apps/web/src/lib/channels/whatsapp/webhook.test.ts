import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { RankedRoute, RouteRequest, RouteSegment } from "@/domain/types";
import type { AgentTurn, PassengerAgent, PassengerInput } from "../types";
import { handleWhatsAppWebhook, type WhatsAppDeps } from "./webhook";

const APP_URL = "https://app.test";

const copacabana = { location: { lat: -22.9649, lng: -43.1786 }, name: "Copacabana" };
const maracana = { location: { lat: -22.9121, lng: -43.2302 }, name: "Maracanã" };
const request: RouteRequest = {
  origin: copacabana,
  destination: maracana,
  departAt: "2026-11-28T14:00:00-03:00",
};

const stop = (name: string, lat: number, lng: number) => ({ stopId: name, name, location: { lat, lng } });
const cardeal = stop("Metrô Cardeal Arcoverde", -22.9646, -43.1805);
const botafogo = stop("Metrô Botafogo", -22.9512, -43.1844);
const central = stop("Metrô Central", -22.9046, -43.1912);
const maracanaStation = stop("Metrô Maracanã", -22.9093, -43.2322);
const geometry = [copacabana.location, maracana.location];

const metroRoute: RouteSegment[] = [
  { id: "w1", mode: "walk", from: copacabana, to: cardeal, geometry, durationSeconds: 240 },
  { id: "m1", mode: "metro", line: "Metrô L1/L4", from: cardeal, to: botafogo, geometry, durationSeconds: 180 },
  { id: "m2", mode: "metro", line: "Metrô L1/L4", from: botafogo, to: central, geometry, durationSeconds: 600 },
  { id: "m3", mode: "metro", line: "Metrô L2", from: central, to: maracanaStation, geometry, durationSeconds: 480 },
  { id: "w2", mode: "walk", from: maracanaStation, to: maracana, geometry, durationSeconds: 180 },
];
const bus = stop("Belfort Roxo", -22.9631, -43.1747);
const busMid = stop("Praça Onze", -22.9101, -43.1983);
const busEnd = stop("Radialista Waldir Amaral", -22.9133, -43.2287);
const busRoute: RouteSegment[] = [
  { id: "w3", mode: "walk", from: copacabana, to: bus, geometry, durationSeconds: 120 },
  { id: "b1", mode: "bus", line: "485", from: bus, to: busMid, geometry, durationSeconds: 1800 },
  { id: "b2", mode: "bus", line: "457", from: busMid, to: busEnd, geometry, durationSeconds: 900 },
  { id: "w4", mode: "walk", from: busEnd, to: maracana, geometry, durationSeconds: 300 },
];

const routes: RankedRoute[] = [
  {
    id: "route-metro",
    category: "fastest",
    segments: metroRoute,
    durationSeconds: 2290,
    fareCents: 750,
    reasons: ["Menor tempo total estimado (38 min) via Metrô L1/L4 + Metrô L2."],
  },
  {
    id: "route-bus",
    category: "cheapest",
    segments: busRoute,
    durationSeconds: 3777,
    fareCents: 500,
    reasons: ["Menor tarifa estimada (R$ 5,00) via ônibus 485 + ônibus 457."],
  },
  {
    id: "route-metro",
    category: "safest",
    segments: metroRoute,
    durationSeconds: 2290,
    fareCents: 750,
    reasons: ["Evita trecho com alerta: Simulado: risco de alagamento na Praça da Bandeira"],
  },
];

const routesTurn: AgentTurn = {
  message: "Encontrei 3 opções de Copacabana até Maracanã.",
  request,
  result: { routes, signalSource: "stub", avoidedClosures: [] },
};

function fakeAgent(reply: (input: PassengerInput) => AgentTurn = () => routesTurn) {
  const inputs: PassengerInput[] = [];
  const agent: PassengerAgent = async (input) => {
    inputs.push(input);
    return reply(input);
  };
  return { agent, inputs };
}

type SentRequest = { url: string; headers: Record<string, string>; body: { session: string; chatId: string; text: string } };

function fakeWaha() {
  const sent: SentRequest[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    sent.push({
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(String(init?.body)),
    });
    return new Response(JSON.stringify({ id: "sent" }), { status: 201 });
  };
  return { sent, config: { baseUrl: "https://waha.test", apiKey: "secret-key", session: "default", fetch } };
}

let messageCounter = 0;
function wahaEvent(payload: Record<string, unknown>, event = "message") {
  messageCounter += 1;
  return JSON.stringify({
    id: `evt_${messageCounter}`,
    event,
    session: "default",
    payload: { id: `msg_${messageCounter}`, from: "5521999999999@c.us", fromMe: false, hasMedia: false, ...payload },
  });
}

const noHeaders = new Headers();

function deps(overrides: Partial<WhatsAppDeps> = {}): WhatsAppDeps {
  return { agent: fakeAgent().agent, appUrl: APP_URL, ...overrides };
}

describe("WhatsApp webhook", () => {
  it("answers a free-text route request with the 3 ranked routes through WAHA", async () => {
    const { agent, inputs } = fakeAgent();
    const waha = fakeWaha();

    const res = await handleWhatsAppWebhook(
      wahaEvent({ body: "de Copacabana para o Maracanã" }),
      noHeaders,
      deps({ agent, waha: waha.config }),
    );

    expect(res.status).toBe(200);
    expect(inputs).toEqual([{ conversationId: "5521999999999@c.us", text: "de Copacabana para o Maracanã" }]);
    expect(waha.sent).toHaveLength(1);
    const call = waha.sent[0]!;
    expect(call.url).toBe("https://waha.test/api/sendText");
    expect(call.headers["x-api-key"]).toBe("secret-key");
    expect(call.body.session).toBe("default");
    expect(call.body.chatId).toBe("5521999999999@c.us");

    const text = call.body.text;
    expect(text).toContain("Encontrei 3 opções de Copacabana até Maracanã.");
    expect(text).toContain("Mais rápida e mais segura");
    expect(text).toContain("Mais barata");
    expect(text).toContain("38 min");
    expect(text).toContain("R$ 7,50");
    expect(text).toContain("R$ 5,00");
    expect(text).toContain("Metrô L1/L4");
    expect(text).toContain("Cardeal Arcoverde → Central");
    expect(text).toContain("Ônibus 485");
    expect(text).toContain("Evita trecho com alerta");
    expect(text).toContain("simulados");
    expect(text).toContain(`${APP_URL}/?from=-22.9649,-43.1786&to=-22.9121,-43.2302`);
  });

  it("lists the metro route once even though it wins two categories", async () => {
    const waha = fakeWaha();
    await handleWhatsAppWebhook(wahaEvent({ body: "copa maraca" }), noHeaders, deps({ waha: waha.config }));
    const text = waha.sent[0]!.body.text;
    expect(text.match(/Cardeal Arcoverde → Central/g)).toHaveLength(1);
  });

  it("relays the agent's follow-up question when the origin is missing", async () => {
    const question = "De onde você vai sair? Manda o bairro ou compartilha sua localização 📍";
    const { agent } = fakeAgent(() => ({ message: question }));
    const waha = fakeWaha();

    await handleWhatsAppWebhook(wahaEvent({ body: "quero ir pra Lapa" }), noHeaders, deps({ agent, waha: waha.config }));

    expect(waha.sent.map((s) => s.body.text)).toEqual([question]);
  });

  it("passes a shared WhatsApp location to the agent as the passenger's position", async () => {
    const { agent, inputs } = fakeAgent();
    await handleWhatsAppWebhook(
      wahaEvent({ body: "", location: { latitude: -22.9711, longitude: -43.1822 } }),
      noHeaders,
      deps({ agent }),
    );
    expect(inputs).toEqual([{ conversationId: "5521999999999@c.us", location: { lat: -22.9711, lng: -43.1822 } }]);
  });

  it.each([
    ["own messages", { fromMe: true, body: "de Copacabana para o Maracanã" }, "message"],
    ["group messages", { from: "120363000000000000@g.us", body: "de Copacabana para o Maracanã" }, "message"],
    ["status broadcasts", { from: "status@broadcast", body: "foto" }, "message"],
    ["other events", { body: "de Copacabana para o Maracanã" }, "message.ack"],
  ])("ignores %s", async (_label, payload, event) => {
    const { agent, inputs } = fakeAgent();
    const waha = fakeWaha();
    const res = await handleWhatsAppWebhook(wahaEvent(payload, event), noHeaders, deps({ agent, waha: waha.config }));
    expect(res.status).toBe(200);
    expect(inputs).toEqual([]);
    expect(waha.sent).toEqual([]);
  });

  it("tells the passenger it only understands text and location when they send audio", async () => {
    const { agent, inputs } = fakeAgent();
    const waha = fakeWaha();
    await handleWhatsAppWebhook(wahaEvent({ body: "", hasMedia: true }), noHeaders, deps({ agent, waha: waha.config }));
    expect(inputs).toEqual([]);
    expect(waha.sent[0]!.body.text).toMatch(/texto/);
  });

  it("answers a redelivered message only once", async () => {
    const { agent, inputs } = fakeAgent();
    const waha = fakeWaha();
    const body = wahaEvent({ body: "de Copacabana para o Maracanã" });
    await handleWhatsAppWebhook(body, noHeaders, deps({ agent, waha: waha.config }));
    await handleWhatsAppWebhook(body, noHeaders, deps({ agent, waha: waha.config }));
    expect(inputs).toHaveLength(1);
    expect(waha.sent).toHaveLength(1);
  });

  it("answers the same dry-run test event every time it is replayed", async () => {
    const body = wahaEvent({ body: "de Copacabana para o Maracanã" });
    const first = await handleWhatsAppWebhook(body, noHeaders, deps());
    const second = await handleWhatsAppWebhook(body, noHeaders, deps());
    expect(first.body.handled).toBe(true);
    expect(second.body.handled).toBe(true);
  });

  it("returns the replies without sending them in a dry run (no WAHA configured)", async () => {
    const res = await handleWhatsAppWebhook(wahaEvent({ body: "de Copacabana para o Maracanã" }), noHeaders, deps());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ handled: true, sent: false, chatId: "5521999999999@c.us" });
    expect(res.body.replies?.[0]).toContain("Mais barata");
  });

  it("apologizes instead of failing when the agent throws", async () => {
    const agent: PassengerAgent = async () => {
      throw new Error("boom");
    };
    const waha = fakeWaha();
    const res = await handleWhatsAppWebhook(wahaEvent({ body: "oi" }), noHeaders, deps({ agent, waha: waha.config }));
    expect(res.status).toBe(200);
    expect(waha.sent[0]!.body.text).toMatch(/Desculpa/);
  });

  describe("with an HMAC key", () => {
    const key = "hook-secret";
    const sign = (raw: string) => createHmac("sha512", key).update(raw).digest("hex");

    it("accepts a correctly signed event", async () => {
      const { agent, inputs } = fakeAgent();
      const raw = wahaEvent({ body: "de Copacabana para o Maracanã" });
      const res = await handleWhatsAppWebhook(
        raw,
        new Headers({ "X-Webhook-Hmac": sign(raw), "X-Webhook-Hmac-Algorithm": "sha512" }),
        deps({ agent, hmacKey: key }),
      );
      expect(res.status).toBe(200);
      expect(inputs).toHaveLength(1);
    });

    it.each([
      ["a missing signature", undefined],
      ["a wrong signature", "deadbeef"],
    ])("rejects %s without calling the agent", async (_label, signature) => {
      const { agent, inputs } = fakeAgent();
      const headers = new Headers(signature ? { "X-Webhook-Hmac": signature } : {});
      const res = await handleWhatsAppWebhook(wahaEvent({ body: "oi" }), headers, deps({ agent, hmacKey: key }));
      expect(res.status).toBe(401);
      expect(inputs).toEqual([]);
    });
  });

  it("rejects a body that is not JSON", async () => {
    const res = await handleWhatsAppWebhook("not json", noHeaders, deps());
    expect(res.status).toBe(400);
  });
});
