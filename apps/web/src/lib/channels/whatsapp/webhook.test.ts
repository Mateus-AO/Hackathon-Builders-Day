import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatRequest, ChatResponse, RankedRoute, RouteRequest, RouteSegment } from "@/domain/types";
import { demoProvider } from "@/lib/chat/agent/demo";
import { handleChatMessage } from "@/lib/chat/handle-chat";
import { createMemoryChatStore } from "@/lib/chat/store";
import { createMemoryRouteChoiceStore } from "./choices";
import { createMemoryDeduper } from "./dedupe";
import { AUDIO_FAILED, MEDIA_NOT_SUPPORTED, OPT_IN_CONFIRMED, OPT_OUT_CONFIRMED, SUBSCRIPTION_FAILED } from "./format";
import { createMemorySubscriberStore } from "./subscribers";
import { DONE_REACTION, REACTION_TIMEOUT_MS, THINKING_REACTION, VEHICLE_REACTIONS } from "./reactions";
import type { DownloadedMedia } from "./waha";
import { handleWhatsAppWebhook, LOCATION_ONLY_TEXT, type WhatsAppDeps } from "./webhook";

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

const routesResponse: ChatResponse = {
  status: "routes",
  message: "De Copacabana para Maracanã.\nMais rápida: 38 min, R$ 7,50, de metrô.",
  request,
  routes,
  avoidedClosures: [
    { segmentId: "s1", location: { lat: -22.91, lng: -43.21 }, reasons: ["Simulado: obra na Praça da Bandeira"] },
  ],
  sources: { agent: "demo", signals: "stub" },
};

const reply = (status: ChatResponse["status"], message: string): ChatResponse => ({
  status,
  message,
  routes: [],
  avoidedClosures: [],
  sources: { agent: "demo", signals: "stub" },
});

function fakeChat(answer: (input: ChatRequest) => ChatResponse = () => routesResponse) {
  const inputs: ChatRequest[] = [];
  const chat = async (input: ChatRequest) => {
    inputs.push(input);
    return answer(input);
  };
  return { chat, inputs };
}

type SentRequest = { url: string; headers: Record<string, string>; body: { session: string; chatId: string; text: string } };
type ReactionRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: { session: string; messageId: string; reaction: string };
};
type DownloadRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  redirect?: RequestRedirect;
};

const SAMPLE_OGG_BYTES = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);

function fakeWaha(options: { failReaction?: boolean; hangReaction?: boolean; mediaResponse?: (url: string) => Response } = {}) {
  const sent: SentRequest[] = [];
  const reactions: ReactionRequest[] = [];
  const downloads: DownloadRequest[] = [];
  const order: ("reaction" | "download" | "sendText")[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    if (url.includes("/api/files/")) {
      order.push("download");
      downloads.push({ method: init?.method ?? "GET", url, headers, redirect: init?.redirect });
      if (options.mediaResponse) return options.mediaResponse(url);
      return new Response(SAMPLE_OGG_BYTES, { status: 200, headers: { "content-type": "audio/ogg; codecs=opus" } });
    }
    const body = JSON.parse(String(init?.body));
    if (url.endsWith("/api/reaction")) {
      order.push("reaction");
      reactions.push({ method: init?.method ?? "GET", url, headers, body });
      if (options.failReaction) {
        return new Response("upstream error", { status: 500 });
      }
      if (options.hangReaction) {
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    order.push("sendText");
    sent.push({ url, headers, body });
    return new Response(JSON.stringify({ id: "sent" }), { status: 201 });
  };
  return {
    sent,
    reactions,
    downloads,
    order,
    config: { baseUrl: "https://waha.test", apiKey: "secret-key", session: "default", fetch },
  };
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
  return { chat: fakeChat().chat, appUrl: APP_URL, isFirstDelivery: createMemoryDeduper(), ...overrides };
}

describe("WhatsApp webhook", () => {
  it("asks which kind of route the passenger wants before sending one", async () => {
    const { chat, inputs } = fakeChat();
    const waha = fakeWaha();

    const res = await handleWhatsAppWebhook(
      wahaEvent({ body: "de Copacabana para o Maracanã" }),
      noHeaders,
      deps({ chat, waha: waha.config, choices: createMemoryRouteChoiceStore() }),
    );

    expect(res.status).toBe(200);
    expect(inputs).toEqual([{ channel: "whatsapp", userId: "5521999999999@c.us", text: "de Copacabana para o Maracanã" }]);
    expect(waha.sent).toHaveLength(1);
    const call = waha.sent[0]!;
    expect(call.url).toBe("https://waha.test/api/sendText");
    expect(call.headers["x-api-key"]).toBe("secret-key");
    expect(call.body.session).toBe("default");
    expect(call.body.chatId).toBe("5521999999999@c.us");

    expect(call.body.text).toBe(
      [
        "🚦 *Copacabana → Maracanã*\nQue tipo de rota você prefere?",
        "1️⃣ ⚡ Mais rápida · 38 min · R$ 7,50\n2️⃣ 💰 Mais barata · 63 min · R$ 5,00\n3️⃣ 🛡️ Mais segura · 38 min · R$ 7,50\n4️⃣ ⭐ Melhor no geral",
        "Responda 1, 2, 3 ou 4.",
      ].join("\n\n"),
    );
    expect(res.body.chat).toEqual({ status: "routes", sources: { agent: "demo", signals: "stub" } });
  });

  it("sends only the chosen route, step by step, when the passenger answers the question", async () => {
    const { chat, inputs } = fakeChat();
    const waha = fakeWaha();
    const choices = createMemoryRouteChoiceStore();
    await handleWhatsAppWebhook(wahaEvent({ body: "de Copacabana para o Maracanã" }), noHeaders, deps({ chat, waha: waha.config, choices }));

    await handleWhatsAppWebhook(wahaEvent({ body: "2" }), noHeaders, deps({ chat, waha: waha.config, choices }));

    expect(inputs).toHaveLength(1);
    const text = waha.sent[1]!.body.text;
    expect(text).toContain("💰 *Mais barata* · Copacabana → Maracanã");
    expect(text).toContain("⏱️ 63 min   💵 R$ 5,00");
    expect(text).toContain("*Passo a passo*\n1. 🚶 Caminhe 2 min até Belfort Roxo\n2. 🚌 *Ônibus 485*: Belfort Roxo → Praça Onze");
    expect(text).toContain("4. 🚶 Caminhe 5 min até o destino");
    expect(text).toContain("• Menor tarifa estimada (R$ 5,00)");
    expect(text).toContain("🚧 Desviei de 1 trecho bloqueado (Simulado: obra na Praça da Bandeira).");
    expect(text).toContain("⚠️ Simulado: bloqueios e riscos");
    expect(text).toContain(`${APP_URL}/?from=-22.9649,-43.1786&to=-22.9121,-43.2302&fromName=Copacabana&toName=Maracan%C3%A3`);
    expect(text).toContain("Ver outra opção: responda 1, 2, 3 ou 4.");
    expect(text).not.toContain("Metrô L1/L4");
  });

  it.each([
    ["mais segura", "🛡️ *Mais segura*", "_Também é a mais rápida._"],
    ["4️⃣", "⭐ *Melhor no geral*", "_Também é a mais rápida e mais segura._"],
    ["rápida", "⚡ *Mais rápida*", "1. 🚶 Caminhe 4 min até Cardeal Arcoverde\n2. 🚇 *Metrô L1/L4*: Cardeal Arcoverde → Central\n3. 🚇 *Metrô L2*: Central → Maracanã"],
  ])("understands the answer %j", async (answer, title, detail) => {
    const waha = fakeWaha();
    const choices = createMemoryRouteChoiceStore();
    await handleWhatsAppWebhook(wahaEvent({ body: "copa maraca" }), noHeaders, deps({ waha: waha.config, choices }));
    await handleWhatsAppWebhook(wahaEvent({ body: answer }), noHeaders, deps({ waha: waha.config, choices }));
    expect(waha.sent[1]!.body.text).toContain(title);
    expect(waha.sent[1]!.body.text).toContain(detail);
  });

  it("treats a full sentence after the question as a new request", async () => {
    const { chat, inputs } = fakeChat();
    const choices = createMemoryRouteChoiceStore();
    await handleWhatsAppWebhook(wahaEvent({ body: "copa maraca" }), noHeaders, deps({ chat, choices }));
    await handleWhatsAppWebhook(wahaEvent({ body: "a mais barata pra Lapa" }), noHeaders, deps({ chat, choices }));
    expect(inputs.map((i) => i.text)).toEqual(["copa maraca", "a mais barata pra Lapa"]);
  });

  it("skips the question when the passenger already said what they prefer", async () => {
    const { chat } = fakeChat(() => ({ ...routesResponse, request: { ...request, preferences: ["cheapest"] } }));
    const res = await handleWhatsAppWebhook(wahaEvent({ body: "a mais barata de copa pro maraca" }), noHeaders, deps({ chat }));
    expect(res.body.replies?.[0]).toMatch(/^💰 \*Mais barata\*/);
  });

  it("omits the simulated notice when the signals are remote", async () => {
    const { chat } = fakeChat(() => ({ ...routesResponse, sources: { agent: "gateway", signals: "remote" } }));
    const res = await handleWhatsAppWebhook(wahaEvent({ body: "copa maraca" }), noHeaders, deps({ chat }));
    expect(res.body.replies?.[0]).not.toContain("⚠️ Simulado");
  });

  it("asks for the origin with a tip to share the location pin", async () => {
    const question = "Indo para Lapa. De onde você sai?";
    const { chat } = fakeChat(() => reply("need_origin", question));
    const waha = fakeWaha();

    await handleWhatsAppWebhook(wahaEvent({ body: "quero ir pra Lapa" }), noHeaders, deps({ chat, waha: waha.config }));

    expect(waha.sent).toHaveLength(1);
    expect(waha.sent[0]!.body.text).toMatch(/^Indo para Lapa\. De onde você sai\?\n\n📍/);
  });

  it.each([
    ["need_destination", "Saindo de Tijuca. Para onde você quer ir?"],
    ["unavailable", "Não consegui calcular rotas agora. Tente de novo em instantes."],
    ["saved_routine", "Rotina salva."],
  ] as const)("relays the %s message as is", async (status, message) => {
    const { chat } = fakeChat(() => reply(status, message));
    const res = await handleWhatsAppWebhook(wahaEvent({ body: "oi" }), noHeaders, deps({ chat }));
    expect(res.body.replies).toEqual([message]);
  });

  it("adds an example when a place is not found", async () => {
    const { chat } = fakeChat(() => reply("not_found", 'Não encontrei "Xpto" no Rio.'));
    const res = await handleWhatsAppWebhook(wahaEvent({ body: "de Xpto pra Lapa" }), noHeaders, deps({ chat }));
    expect(res.body.replies?.[0]).toContain("de Copacabana para o Maracanã");
  });

  it("caps long messages at the chat's 500 characters", async () => {
    const { chat, inputs } = fakeChat();
    await handleWhatsAppWebhook(wahaEvent({ body: "a".repeat(800) }), noHeaders, deps({ chat }));
    expect(inputs[0]!.text).toHaveLength(500);
  });

  it("passes a shared WhatsApp location to the agent as the passenger's position", async () => {
    const { chat, inputs } = fakeChat();
    await handleWhatsAppWebhook(
      wahaEvent({ body: "", location: { latitude: -22.9711, longitude: -43.1822 } }),
      noHeaders,
      deps({ chat }),
    );
    expect(inputs).toEqual([
      { channel: "whatsapp", userId: "5521999999999@c.us", text: LOCATION_ONLY_TEXT, location: { lat: -22.9711, lng: -43.1822 } },
    ]);
  });

  it.each([
    ["own messages", { fromMe: true, body: "de Copacabana para o Maracanã" }, "message"],
    ["group messages", { from: "120363000000000000@g.us", body: "de Copacabana para o Maracanã" }, "message"],
    ["status broadcasts", { from: "status@broadcast", body: "foto" }, "message"],
    ["other events", { body: "de Copacabana para o Maracanã" }, "message.ack"],
  ])("ignores %s", async (_label, payload, event) => {
    const { chat, inputs } = fakeChat();
    const waha = fakeWaha();
    const res = await handleWhatsAppWebhook(wahaEvent(payload, event), noHeaders, deps({ chat, waha: waha.config }));
    expect(res.status).toBe(200);
    expect(inputs).toEqual([]);
    expect(waha.sent).toEqual([]);
    expect(waha.reactions).toEqual([]);
  });

  it.each([
    ["an image", { body: "", hasMedia: true, media: { url: "http://localhost:3000/api/files/pic.jpg", mimetype: "image/jpeg" } }],
    ["a sticker", { body: "", hasMedia: true, media: { url: "http://localhost:3000/api/files/s.webp", mimetype: "image/webp" } }],
    ["unknown media without metadata", { body: "", hasMedia: true }],
  ])("tells the passenger it understands text, audio and location when they send %s", async (_label, payload) => {
    const { chat, inputs } = fakeChat();
    const waha = fakeWaha();
    await handleWhatsAppWebhook(wahaEvent(payload), noHeaders, deps({ chat, waha: waha.config }));
    expect(inputs).toEqual([]);
    expect(waha.downloads).toEqual([]);
    expect(waha.sent[0]!.body.text).toBe(MEDIA_NOT_SUPPORTED);
    expect(waha.sent[0]!.body.text).toMatch(/texto.*áudio.*localização/i);
  });

  it("answers a redelivered message only once", async () => {
    const { chat, inputs } = fakeChat();
    const waha = fakeWaha();
    const isFirstDelivery = createMemoryDeduper();
    const body = wahaEvent({ body: "de Copacabana para o Maracanã" });
    await handleWhatsAppWebhook(body, noHeaders, deps({ chat, waha: waha.config, isFirstDelivery }));
    await handleWhatsAppWebhook(body, noHeaders, deps({ chat, waha: waha.config, isFirstDelivery }));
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
    expect(res.body.replies?.[0]).toContain("Mais barata · 63 min");
  });

  it("does not answer a passenger over the rate limit", async () => {
    const { chat, inputs } = fakeChat();
    const waha = fakeWaha();
    const res = await handleWhatsAppWebhook(
      wahaEvent({ body: "oi" }),
      noHeaders,
      deps({ chat, waha: waha.config, allow: async () => false }),
    );
    expect(res.status).toBe(200);
    expect(inputs).toEqual([]);
    expect(waha.sent).toEqual([]);
    expect(waha.reactions).toEqual([]);
  });

  it("answers 429 to a dry run over the rate limit", async () => {
    const res = await handleWhatsAppWebhook(wahaEvent({ body: "oi" }), noHeaders, deps({ allow: async () => false }));
    expect(res.status).toBe(429);
  });

  it("apologizes instead of failing when the chat throws", async () => {
    const chat = async (): Promise<ChatResponse> => {
      throw new Error("boom");
    };
    const waha = fakeWaha();
    const res = await handleWhatsAppWebhook(wahaEvent({ body: "oi" }), noHeaders, deps({ chat, waha: waha.config }));
    expect(res.status).toBe(200);
    expect(waha.sent[0]!.body.text).toMatch(/Desculpa/);
  });

  describe("status reactions (🤔 → vehicle → 👍) for opted-in passengers", () => {
    const passenger = "5521999999999@c.us";
    const routeRequest = "de Copacabana para o Maracanã";

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    async function optedIn() {
      const subscribers = createMemorySubscriberStore();
      await subscribers.add(passenger);
      return subscribers;
    }

    /** Chat que leva `ms` para responder, no relógio falso. */
    function slowChat(ms: number): WhatsAppDeps["chat"] {
      const { chat } = fakeChat();
      return (input) => new Promise((resolve) => setTimeout(() => resolve(chat(input)), ms));
    }

    /** Roda o webhook com o relógio falso e devolve a resposta e a fila de reações agendada no `after`. */
    async function run(waha: ReturnType<typeof fakeWaha>, overrides: Partial<WhatsAppDeps>, chatMs: number) {
      const queues: Promise<void>[] = [];
      const pending = handleWhatsAppWebhook(
        wahaEvent({ id: "false_5521999999999@c.us_ABC123", body: routeRequest }),
        noHeaders,
        deps({ chat: slowChat(chatMs), waha: waha.config, runAfterResponse: (task) => queues.push(task), ...overrides }),
      );
      await vi.advanceTimersByTimeAsync(chatMs);
      const res = await pending;
      return { res, queues };
    }

    const emojis = (waha: ReturnType<typeof fakeWaha>) => waha.reactions.map((r) => r.body.reaction);

    /** Deixa o relógio falso correr até a fila do `after` terminar. */
    async function drain(queues: Promise<void>[]) {
      await vi.advanceTimersByTimeAsync(REACTION_TIMEOUT_MS * 4);
      await Promise.all(queues);
    }

    it("reacts 🤔 on arrival, a vehicle after 1s and 👍 once the reply is sent", async () => {
      const waha = fakeWaha();
      const { res, queues } = await run(waha, { subscribers: await optedIn() }, 1500);
      await drain(queues);

      expect(res.status).toBe(200);
      expect(res.body.sent).toBe(true);
      const [thinking, vehicle, done] = emojis(waha);
      expect(emojis(waha)).toHaveLength(3);
      expect(thinking).toBe(THINKING_REACTION);
      expect(VEHICLE_REACTIONS).toContain(vehicle);
      expect(done).toBe(DONE_REACTION);
      expect(waha.order).toEqual(["reaction", "reaction", "sendText", "reaction"]);
      expect(waha.reactions[0]).toEqual({
        method: "PUT",
        url: "https://waha.test/api/reaction",
        headers: { "content-type": "application/json", "x-api-key": "secret-key" },
        body: { session: "default", messageId: "false_5521999999999@c.us_ABC123", reaction: THINKING_REACTION },
      });
      expect(queues).toHaveLength(1);
    });

    it("sends the reply at once on a reply under 1s, then the vehicle and 👍 with a visible window each", async () => {
      const waha = fakeWaha();
      const { res, queues } = await run(waha, { subscribers: await optedIn() }, 200);

      expect(res.body.sent).toBe(true);
      expect(waha.order.slice(0, 2)).toEqual(["reaction", "sendText"]);
      expect(emojis(waha)).not.toContain(DONE_REACTION);
      await drain(queues);

      const [thinking, vehicle, done] = emojis(waha);
      expect(thinking).toBe(THINKING_REACTION);
      expect(VEHICLE_REACTIONS).toContain(vehicle);
      expect(done).toBe(DONE_REACTION);
      expect(emojis(waha)).toHaveLength(3);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("still replies, with status 200, when every WAHA reaction fails", async () => {
      const waha = fakeWaha({ failReaction: true });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { res, queues } = await run(waha, { subscribers: await optedIn() }, 1500);
      await drain(queues);

      expect(res.status).toBe(200);
      expect(res.body.sent).toBe(true);
      expect(waha.sent).toHaveLength(1);
      expect(emojis(waha)).toHaveLength(3);
      for (const [, detail] of warn.mock.calls) {
        expect(String(detail)).not.toMatch(/Copacabana|5521999999999|secret-key/);
      }
      warn.mockRestore();
    });

    it("replies without waiting for a WAHA reaction that hangs, then gives up after the short timeout", async () => {
      const waha = fakeWaha({ hangReaction: true });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { res, queues } = await run(waha, { subscribers: await optedIn() }, 100);

      expect(res.status).toBe(200);
      expect(res.body.sent).toBe(true);
      expect(emojis(waha)[0]).toBe(THINKING_REACTION);
      expect(emojis(waha)).not.toContain(DONE_REACTION);

      await drain(queues);
      const [thinking, vehicle, done] = emojis(waha);
      expect([thinking, done]).toEqual([THINKING_REACTION, DONE_REACTION]);
      expect(VEHICLE_REACTIONS).toContain(vehicle);
      expect(vi.getTimerCount()).toBe(0);
      warn.mockRestore();
    });

    it("reacts to a passenger who has not opted in", async () => {
      const waha = fakeWaha();
      const { res, queues } = await run(waha, { subscribers: createMemorySubscriberStore() }, 1500);
      await drain(queues);
      await vi.advanceTimersByTimeAsync(5000);

      expect(res.body.sent).toBe(true);
      expect(emojis(waha)).toEqual([THINKING_REACTION, expect.any(String), DONE_REACTION]);
    });

    it("sends nothing to WAHA in a dry run", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const queues: Promise<void>[] = [];
      const pending = handleWhatsAppWebhook(
        wahaEvent({ body: routeRequest }),
        noHeaders,
        deps({ chat: slowChat(1500), runAfterResponse: (task) => queues.push(task) }),
      );
      await vi.advanceTimersByTimeAsync(1500);
      const res = await pending;

      expect(res.body.sent).toBe(false);
      expect(queues).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("with an HMAC key", () => {
    const key = "hook-secret";
    const sign = (raw: string) => createHmac("sha512", key).update(raw).digest("hex");

    it("accepts a correctly signed event", async () => {
      const { chat, inputs } = fakeChat();
      const raw = wahaEvent({ body: "de Copacabana para o Maracanã" });
      const res = await handleWhatsAppWebhook(
        raw,
        new Headers({ "X-Webhook-Hmac": sign(raw), "X-Webhook-Hmac-Algorithm": "sha512" }),
        deps({ chat, hmacKey: key }),
      );
      expect(res.status).toBe(200);
      expect(inputs).toHaveLength(1);
    });

    it.each([
      ["a missing signature", undefined],
      ["a wrong signature", "deadbeef"],
    ])("rejects %s without calling the agent", async (_label, signature) => {
      const { chat, inputs } = fakeChat();
      const headers = new Headers(signature ? { "X-Webhook-Hmac": signature } : {});
      const res = await handleWhatsAppWebhook(wahaEvent({ body: "oi" }), headers, deps({ chat, hmacKey: key }));
      expect(res.status).toBe(401);
      expect(inputs).toEqual([]);
    });
  });

  it("rejects a body that is not JSON", async () => {
    const res = await handleWhatsAppWebhook("not json", noHeaders, deps());
    expect(res.status).toBe(400);
  });

  describe("explicit opt-in for proactive alerts", () => {
    it.each(["avisar", " Avisar! ", "/AVISAR", "avisar."])("subscribes on %j and confirms without calling the agent", async (body) => {
      const subscribers = createMemorySubscriberStore();
      const { chat, inputs } = fakeChat();
      const waha = fakeWaha();
      const res = await handleWhatsAppWebhook(
        wahaEvent({ from: "553198641824@c.us", body }),
        noHeaders,
        deps({ chat, waha: waha.config, subscribers }),
      );
      expect(res.status).toBe(200);
      expect(inputs).toEqual([]);
      expect(await subscribers.list()).toEqual(["553198641824@c.us"]);
      expect(waha.sent[0]!.body.text).toBe(OPT_IN_CONFIRMED);
      expect(OPT_IN_CONFIRMED).toContain("*parar*");
    });

    it("unsubscribes on parar and explains how to come back", async () => {
      const subscribers = createMemorySubscriberStore();
      await subscribers.add("553198641824@c.us");
      await subscribers.add("5521911111111@c.us");
      const waha = fakeWaha();
      await handleWhatsAppWebhook(
        wahaEvent({ from: "553198641824@c.us", body: "Parar!" }),
        noHeaders,
        deps({ waha: waha.config, subscribers }),
      );
      expect(await subscribers.list()).toEqual(["5521911111111@c.us"]);
      expect(waha.sent[0]!.body.text).toBe(OPT_OUT_CONFIRMED);
      expect(OPT_OUT_CONFIRMED).toContain("*avisar*");
    });

    it("does not subscribe a passenger who only asks for routes, and offers the opt-in in the reply", async () => {
      const subscribers = createMemorySubscriberStore();
      const waha = fakeWaha();
      await handleWhatsAppWebhook(
        wahaEvent({ body: "de Copacabana para o Maracanã" }),
        noHeaders,
        deps({ waha: waha.config, subscribers }),
      );
      const choices = createMemoryRouteChoiceStore();
      await handleWhatsAppWebhook(wahaEvent({ body: "copa maraca" }), noHeaders, deps({ waha: waha.config, subscribers, choices }));
      await handleWhatsAppWebhook(wahaEvent({ body: "1" }), noHeaders, deps({ waha: waha.config, subscribers, choices }));
      expect(await subscribers.list()).toEqual([]);
      expect(waha.sent.at(-1)!.body.text).toContain("Alertas de interdição: mande *avisar*.");
    });

    it.each(["pode me avisar quando chegar na Lapa?", "quero parar no Maracanã saindo de Copacabana"])(
      "routes a sentence that merely contains the word (%j)",
      async (body) => {
        const subscribers = createMemorySubscriberStore();
        await subscribers.add("5521999999999@c.us");
        const { chat, inputs } = fakeChat();
        const waha = fakeWaha();
        await handleWhatsAppWebhook(wahaEvent({ body }), noHeaders, deps({ chat, waha: waha.config, subscribers }));
        expect(inputs.map((i) => i.text)).toEqual([body]);
        expect(await subscribers.list()).toEqual(["5521999999999@c.us"]);
      },
    );

    it("in a dry run, replies with the confirmation but stores nothing", async () => {
      const subscribers = createMemorySubscriberStore();
      const res = await handleWhatsAppWebhook(wahaEvent({ body: "avisar" }), noHeaders, deps({ subscribers }));
      expect(res.body.replies).toEqual([OPT_IN_CONFIRMED]);
      expect(res.body.sent).toBe(false);
      expect(await subscribers.list()).toEqual([]);
    });

    it("tells the passenger to retry when the store fails, instead of confirming", async () => {
      const waha = fakeWaha();
      const failing = {
        add: async () => {},
        list: async () => [],
        remove: async () => {
          throw new Error("redis offline");
        },
      };
      const res = await handleWhatsAppWebhook(
        wahaEvent({ body: "parar" }),
        noHeaders,
        deps({ waha: waha.config, subscribers: failing }),
      );
      expect(res.status).toBe(200);
      expect(waha.sent[0]!.body.text).toBe(SUBSCRIPTION_FAILED);
    });
  });

  describe("audio messages (voice notes and audio files)", () => {
    const voicePayload = {
      body: "",
      hasMedia: true,
      media: {
        url: "http://localhost:3000/api/files/voice.ogg",
        mimetype: "audio/ogg; codecs=opus",
      },
    };

    it("downloads audio via waha.baseUrl with X-Api-Key, transcribes, routes and echoes transcript with external notice", async () => {
      const { chat, inputs } = fakeChat();
      const waha = fakeWaha();
      const receivedMedia: DownloadedMedia[] = [];
      const transcribe = async (audio: DownloadedMedia) => {
        receivedMedia.push(audio);
        return "de Copacabana\n  para o Maracanã";
      };

      const res = await handleWhatsAppWebhook(
        wahaEvent(voicePayload),
        noHeaders,
        deps({ chat, waha: waha.config, transcribe }),
      );

      expect(res.status).toBe(200);
      expect(res.body.sent).toBe(true);
      expect(waha.downloads).toEqual([
        {
          method: "GET",
          url: "https://waha.test/api/files/voice.ogg",
          headers: { "x-api-key": "secret-key" },
          redirect: "error",
        },
      ]);
      expect(receivedMedia).toEqual([{ bytes: SAMPLE_OGG_BYTES, mediaType: "audio/ogg" }]);
      expect(inputs).toEqual([
        { channel: "whatsapp", userId: "5521999999999@c.us", text: "de Copacabana\n  para o Maracanã" },
      ]);
      expect(waha.sent).toHaveLength(1);
      const replyText = waha.sent[0]!.body.text;
      expect(replyText).toMatch(
        /^🎙️ Entendi: "de Copacabana para o Maracanã"\n_Áudio transcrito por serviço externo\._\n\n/,
      );
      expect(replyText).toContain("🚦 *Copacabana → Maracanã*");
    });

    it("detects voice notes via _data.type when mimetype is absent and preserves payload audio mediaType over octet-stream", async () => {
      const receivedMedia: DownloadedMedia[] = [];
      const waha = fakeWaha({
        mediaResponse: () => new Response(SAMPLE_OGG_BYTES, { status: 200, headers: { "content-type": "application/octet-stream" } }),
      });

      await handleWhatsAppWebhook(
        wahaEvent({
          body: "",
          hasMedia: true,
          media: { url: "http://localhost:3000/api/files/ptt.ogg" },
          _data: { type: "ptt" },
        }),
        noHeaders,
        deps({
          waha: waha.config,
          transcribe: async (audio) => {
            receivedMedia.push(audio);
            return "de Copacabana para o Maracanã";
          },
        }),
      );

      await handleWhatsAppWebhook(
        wahaEvent({
          body: "",
          hasMedia: true,
          media: { url: "http://localhost:3000/api/files/clip.m4a", mimetype: "AUDIO/MP4; charset=utf-8" },
        }),
        noHeaders,
        deps({
          waha: waha.config,
          transcribe: async (audio) => {
            receivedMedia.push(audio);
            return "de Copacabana para o Maracanã";
          },
        }),
      );

      expect(receivedMedia.map((m) => m.mediaType)).toEqual(["audio/ogg", "audio/mp4"]);
    });

    it("handles spoken avisar and parar commands with transcript echo and external notice", async () => {
      const subscribers = createMemorySubscriberStore();
      const { chat, inputs } = fakeChat();
      const waha = fakeWaha();

      await handleWhatsAppWebhook(
        wahaEvent({ ...voicePayload, from: "5521988887777@c.us" }),
        noHeaders,
        deps({ chat, waha: waha.config, subscribers, transcribe: async () => "Avisar!" }),
      );
      expect(await subscribers.list()).toEqual(["5521988887777@c.us"]);
      expect(waha.sent[0]!.body.text).toBe(
        `🎙️ Entendi: "Avisar!"\n_Áudio transcrito por serviço externo._\n\n${OPT_IN_CONFIRMED}`,
      );

      await handleWhatsAppWebhook(
        wahaEvent({ ...voicePayload, from: "5521988887777@c.us" }),
        noHeaders,
        deps({ chat, waha: waha.config, subscribers, transcribe: async () => "parar" }),
      );
      expect(await subscribers.list()).toEqual([]);
      expect(waha.sent[1]!.body.text).toBe(
        `🎙️ Entendi: "parar"\n_Áudio transcrito por serviço externo._\n\n${OPT_OUT_CONFIRMED}`,
      );
      expect(inputs).toEqual([]);
    });

    it("asks the passenger to write when media.url is missing", async () => {
      const { chat, inputs } = fakeChat();
      const waha = fakeWaha();
      const res = await handleWhatsAppWebhook(
        wahaEvent({ body: "", hasMedia: true, media: { mimetype: "audio/ogg; codecs=opus" } }),
        noHeaders,
        deps({ chat, waha: waha.config, transcribe: async () => "nunca" }),
      );
      expect(res.status).toBe(200);
      expect(inputs).toEqual([]);
      expect(waha.downloads).toEqual([]);
      expect(waha.sent[0]!.body.text).toBe(AUDIO_FAILED);
    });

    it.each([404, 500])("asks the passenger to write when WAHA media download returns HTTP %i", async (status) => {
      const { chat, inputs } = fakeChat();
      const waha = fakeWaha({ mediaResponse: () => new Response("err", { status }) });
      const res = await handleWhatsAppWebhook(
        wahaEvent(voicePayload),
        noHeaders,
        deps({ chat, waha: waha.config, transcribe: async () => "nunca" }),
      );
      expect(res.status).toBe(200);
      expect(inputs).toEqual([]);
      expect(waha.sent[0]!.body.text).toBe(AUDIO_FAILED);
    });

    it.each([
      "https://evil.test/steal.ogg",
      "/etc/passwd",
      "http://localhost:3000/api/files/../../etc/passwd",
      "http://localhost:3000/api/files/%2e%2e/secret.ogg",
      "file:///api/files/voice.ogg",
    ])("rejects disallowed media URL %j without fetching it and asks the passenger to write", async (badUrl) => {
      const { chat, inputs } = fakeChat();
      const waha = fakeWaha();
      const res = await handleWhatsAppWebhook(
        wahaEvent({ body: "", hasMedia: true, media: { url: badUrl, mimetype: "audio/ogg" } }),
        noHeaders,
        deps({ chat, waha: waha.config, transcribe: async () => "nunca" }),
      );
      expect(res.status).toBe(200);
      expect(inputs).toEqual([]);
      expect(waha.downloads).toEqual([]);
      expect(waha.sent[0]!.body.text).toBe(AUDIO_FAILED);
    });

    it("rejects oversized audio declared in Content-Length without calling the transcriber", async () => {
      let transcribeCalls = 0;
      const waha = fakeWaha({
        mediaResponse: () =>
          new Response(SAMPLE_OGG_BYTES, {
            status: 200,
            headers: { "content-type": "audio/ogg", "content-length": String(6 * 1024 * 1024) },
          }),
      });
      const res = await handleWhatsAppWebhook(
        wahaEvent(voicePayload),
        noHeaders,
        deps({
          waha: waha.config,
          transcribe: async () => {
            transcribeCalls += 1;
            return "nunca";
          },
        }),
      );
      expect(res.status).toBe(200);
      expect(transcribeCalls).toBe(0);
      expect(waha.sent[0]!.body.text).toBe(AUDIO_FAILED);
    });

    it("rejects oversized streamed audio without Content-Length and cancels the stream", async () => {
      let transcribeCalls = 0;
      let cancelled = false;
      const chunk = new Uint8Array(1024 * 1024);
      const waha = fakeWaha({
        mediaResponse: () => {
          let emitted = 0;
          const stream = new ReadableStream<Uint8Array>({
            pull(controller) {
              emitted += 1;
              if (emitted <= 8) {
                controller.enqueue(chunk);
              } else {
                controller.close();
              }
            },
            cancel() {
              cancelled = true;
            },
          });
          return new Response(stream, { status: 200, headers: { "content-type": "audio/ogg" } });
        },
      });
      const res = await handleWhatsAppWebhook(
        wahaEvent(voicePayload),
        noHeaders,
        deps({
          waha: waha.config,
          transcribe: async () => {
            transcribeCalls += 1;
            return "nunca";
          },
        }),
      );
      expect(res.status).toBe(200);
      expect(cancelled).toBe(true);
      expect(transcribeCalls).toBe(0);
      expect(waha.sent[0]!.body.text).toBe(AUDIO_FAILED);
    });

    it("asks the passenger to write when transcribe is missing, throws, or returns empty", async () => {
      const waha = fakeWaha();
      const { chat, inputs } = fakeChat();

      await handleWhatsAppWebhook(wahaEvent(voicePayload), noHeaders, deps({ chat, waha: waha.config }));
      await handleWhatsAppWebhook(
        wahaEvent(voicePayload),
        noHeaders,
        deps({
          chat,
          waha: waha.config,
          transcribe: async () => {
            throw new Error("quota exceeded");
          },
        }),
      );
      await handleWhatsAppWebhook(
        wahaEvent(voicePayload),
        noHeaders,
        deps({ chat, waha: waha.config, transcribe: async () => "   " }),
      );

      expect(inputs).toEqual([]);
      expect(waha.sent.map((s) => s.body.text)).toEqual([AUDIO_FAILED, AUDIO_FAILED, AUDIO_FAILED]);
    });

    it("never logs the transcript text on success or failure", async () => {
      const secretTranscript = "SEGREDO_UNICO_DO_PASSAGEIRO_987654 de Copacabana para o Maracanã";
      const spies = [
        vi.spyOn(console, "log").mockImplementation(() => {}),
        vi.spyOn(console, "info").mockImplementation(() => {}),
        vi.spyOn(console, "warn").mockImplementation(() => {}),
        vi.spyOn(console, "error").mockImplementation(() => {}),
      ];
      try {
        const waha = fakeWaha();
        await handleWhatsAppWebhook(
          wahaEvent(voicePayload),
          noHeaders,
          deps({ waha: waha.config, transcribe: async () => secretTranscript }),
        );
        await handleWhatsAppWebhook(
          wahaEvent(voicePayload),
          noHeaders,
          deps({
            waha: waha.config,
            transcribe: async () => {
              throw new Error(`falhou com ${secretTranscript}`);
            },
          }),
        );
        await handleWhatsAppWebhook(
          wahaEvent(voicePayload),
          noHeaders,
          deps({
            waha: waha.config,
            transcribe: async () => secretTranscript,
            chat: async () => {
              throw new Error(`erro contendo ${secretTranscript}`);
            },
          }),
        );

        const allLogged = spies
          .flatMap((spy) => spy.mock.calls)
          .flat()
          .map((arg) => (arg instanceof Error ? `${arg.name} ${arg.message}` : String(arg)))
          .join(" ");
        expect(allLogged).not.toContain("SEGREDO_UNICO_DO_PASSAGEIRO_987654");
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    });
  });
});

describe("WhatsApp webhook with the real handleChatMessage (demo agent)", () => {
  function realChat() {
    const store = createMemoryChatStore();
    const planned: RouteRequest[] = [];
    const chat = (input: ChatRequest) =>
      handleChatMessage(input, {
        store,
        links: [{ provider: demoProvider, timeoutMs: 1000 }],
        planRoutes: async (req) => {
          planned.push(req);
          return { routes, signalSource: "stub", avoidedClosures: [] };
        },
      });
    return { chat, planned };
  }

  it("answers a free-text request with the ranked routes and the map link", async () => {
    const { chat } = realChat();
    const choices = createMemoryRouteChoiceStore();
    const res = await handleWhatsAppWebhook(wahaEvent({ body: "da Tijuca pra Lapa" }), noHeaders, deps({ chat, choices }));
    expect(res.body.chat?.status).toBe("routes");
    expect(res.body.replies![0]!).toContain("🚦 *Tijuca → Lapa*");
    const picked = await handleWhatsAppWebhook(wahaEvent({ body: "1" }), noHeaders, deps({ chat, choices }));
    expect(picked.body.replies![0]!).toContain("fromName=Tijuca&toName=Lapa");
  });

  it("uses a location pin sent after the destination as the origin", async () => {
    const { chat, planned } = realChat();
    const first = await handleWhatsAppWebhook(wahaEvent({ body: "quero ir pra Lapa" }), noHeaders, deps({ chat }));
    expect(first.body.chat?.status).toBe("need_origin");

    const pin = { lat: -22.9711, lng: -43.1822 };
    const second = await handleWhatsAppWebhook(
      wahaEvent({ body: "/9j/4AAQSkZJRgABAQAAAQABAAD", location: { latitude: pin.lat, longitude: pin.lng } }),
      noHeaders,
      deps({ chat }),
    );
    expect(second.body.chat?.status).toBe("routes");
    expect(planned[0]?.origin).toEqual({ name: "Sua localização", location: pin });
    expect(planned[0]?.destination.name).toBe("Lapa");
  });

  it("asks for the destination after a location pin alone", async () => {
    const { chat } = realChat();
    const res = await handleWhatsAppWebhook(
      wahaEvent({ body: "", location: { latitude: -22.9711, longitude: -43.1822 } }),
      noHeaders,
      deps({ chat }),
    );
    expect(res.body.chat?.status).toBe("need_destination");
    expect(res.body.replies?.[0]).toContain("Sua localização");
  });

  it("routes a transcribed voice note end-to-end through handleChatMessage and echoes the transcript", async () => {
    const { chat } = realChat();
    const waha = fakeWaha();
    const res = await handleWhatsAppWebhook(
      wahaEvent({
        body: "",
        hasMedia: true,
        media: { url: "http://localhost:3000/api/files/rota.ogg", mimetype: "audio/ogg; codecs=opus" },
      }),
      noHeaders,
      deps({
        chat,
        waha: waha.config,
        transcribe: async () => "da Tijuca pra Lapa",
      }),
    );
    expect(res.body.chat?.status).toBe("routes");
    const text = waha.sent[0]!.body.text;
    expect(text).toMatch(/^🎙️ Entendi: "da Tijuca pra Lapa"\n_Áudio transcrito por serviço externo\._\n\n/);
    expect(text).toContain("🚦 *Tijuca → Lapa*");
  });
});
