import { createHmac, timingSafeEqual } from "node:crypto";
import type { LatLng } from "@/domain/types";

export type WahaConfig = {
  /** URL pública do WAHA, sem barra no fim. */
  baseUrl: string;
  apiKey: string;
  session: string;
  fetch?: typeof globalThis.fetch;
};

export type WahaClient = {
  sendText(chatId: string, text: string): Promise<void>;
  /** `timeoutMs` aborta a chamada; o erro traz só o status, nunca o corpo do WAHA. */
  react(messageId: string, reaction: string, timeoutMs?: number): Promise<void>;
};

const SEND_TIMEOUT_MS = 8000;

export function createWahaClient(config: WahaConfig): WahaClient {
  const doFetch = config.fetch ?? globalThis.fetch;
  const headers = { "Content-Type": "application/json", "X-Api-Key": config.apiKey };
  return {
    async sendText(chatId, text) {
      const res = await doFetch(`${config.baseUrl}/api/sendText`, {
        method: "POST",
        headers,
        body: JSON.stringify({ session: config.session, chatId, text }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!res.ok) {
        throw new Error(`WAHA sendText ${res.status}: ${(await res.text()).slice(0, 200)}`);
      }
    },
    async react(messageId, reaction, timeoutMs = SEND_TIMEOUT_MS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await doFetch(`${config.baseUrl}/api/reaction`, {
          method: "PUT",
          headers,
          body: JSON.stringify({ session: config.session, messageId, reaction }),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`WAHA reaction ${res.status}`);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Lê o WAHA das variáveis de ambiente; `undefined` se faltar alguma. */
export function wahaConfigFromEnv(env: NodeJS.ProcessEnv = process.env): WahaConfig | undefined {
  const baseUrl = env.WAHA_BASE_URL?.trim().replace(/\/+$/, "");
  const apiKey = env.WAHA_API_KEY?.trim();
  if (!baseUrl || !apiKey) return undefined;
  return { baseUrl, apiKey, session: env.WAHA_SESSION?.trim() || "default" };
}

/** Mensagem recebida de uma pessoa (não de grupo, canal ou do próprio bot). */
export type IncomingWhatsAppMessage = {
  messageId: string;
  chatId: string;
  text?: string;
  location?: LatLng;
  hasMedia: boolean;
};

export type ParsedWahaEvent =
  | { kind: "message"; message: IncomingWhatsAppMessage }
  | { kind: "ignored"; reason: string };

const NON_PERSON_CHAT = /@(g\.us|newsletter|broadcast)$/;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

function readLocation(payload: Record<string, unknown>): LatLng | undefined {
  const location = asRecord(payload.location);
  const data = asRecord(payload._data);
  const lat = finiteNumber(location?.latitude) ?? finiteNumber(data?.lat);
  const lng = finiteNumber(location?.longitude) ?? finiteNumber(data?.lng);
  return lat !== undefined && lng !== undefined ? { lat, lng } : undefined;
}

/** Converte o corpo do webhook do WAHA; `undefined` se não tiver o formato de um evento. */
export function parseWahaEvent(body: unknown): ParsedWahaEvent | undefined {
  const event = asRecord(body);
  if (!event || typeof event.event !== "string") return undefined;
  if (event.event !== "message") return { kind: "ignored", reason: `evento ${event.event}` };

  const payload = asRecord(event.payload);
  if (!payload || typeof payload.from !== "string" || typeof payload.id !== "string") return undefined;
  if (payload.fromMe === true) return { kind: "ignored", reason: "mensagem do próprio bot" };
  if (NON_PERSON_CHAT.test(payload.from)) return { kind: "ignored", reason: "grupo, canal ou status" };

  const location = readLocation(payload);
  // Num pin de localização, o `body` do WAHA (engine WEBJS) é a miniatura do mapa em base64, não texto.
  const text = !location && typeof payload.body === "string" && payload.body.trim() ? payload.body.trim() : undefined;
  return {
    kind: "message",
    message: {
      messageId: payload.id,
      chatId: payload.from,
      text,
      location,
      hasMedia: payload.hasMedia === true,
    },
  };
}

/** Compara segredos em tempo constante. */
export function secretsMatch(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Confere o `X-Webhook-Hmac` (HMAC-SHA512 do corpo cru, em hex) que o WAHA envia. */
export function isValidWahaSignature(rawBody: string, signature: string | null, key: string): boolean {
  if (!signature) return false;
  const expected = createHmac("sha512", key).update(rawBody).digest("hex");
  return secretsMatch(signature.trim().toLowerCase(), expected);
}
