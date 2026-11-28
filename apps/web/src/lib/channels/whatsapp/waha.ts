import { createHmac, timingSafeEqual } from "node:crypto";
import type { LatLng } from "@/domain/types";

export type WahaConfig = {
  /** URL pública do WAHA, sem barra no fim. */
  baseUrl: string;
  apiKey: string;
  session: string;
  fetch?: typeof globalThis.fetch;
};

export type DownloadedMedia = { bytes: Uint8Array; mediaType: string };

export type WahaClient = {
  sendText(chatId: string, text: string): Promise<void>;
  /** `timeoutMs` aborta a chamada; o erro traz só o status, nunca o corpo do WAHA. */
  react(messageId: string, reaction: string, timeoutMs?: number): Promise<void>;
  downloadMedia(mediaUrl: string, maxBytes?: number, fallbackMediaType?: string): Promise<DownloadedMedia>;
};

const SEND_TIMEOUT_MS = 8000;
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const DEFAULT_AUDIO_MEDIA_TYPE = "audio/ogg";
const ALLOWED_MEDIA_PATH_PREFIX = "/api/files/";

function normalizeAudioMediaType(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const base = raw.split(";", 1)[0]?.trim().toLowerCase();
  return base && base.startsWith("audio/") && base.length > "audio/".length ? base : undefined;
}

function resolveMediaUrl(mediaUrl: string, baseUrl: string): string {
  const parsed = new URL(mediaUrl, baseUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("WAHA media protocolo inválido");
  }
  if (!parsed.pathname.startsWith(ALLOWED_MEDIA_PATH_PREFIX) || parsed.pathname === ALLOWED_MEDIA_PATH_PREFIX) {
    throw new Error("WAHA media caminho não permitido");
  }
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    throw new Error("WAHA media caminho inválido");
  }
  if (/(^|\/)\.\.(\/|$)/.test(decodedPath) || decodedPath.includes("\\")) {
    throw new Error("WAHA media caminho não permitido");
  }
  return `${baseUrl}${parsed.pathname}${parsed.search}`;
}

async function readBoundedBytes(res: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLengthHeader = res.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await res.body?.cancel();
      throw new Error(`WAHA media excede ${maxBytes} bytes`);
    }
  }
  if (!res.body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new Error(`WAHA media excede ${maxBytes} bytes`);
    }
    if (bytes.byteLength === 0) {
      throw new Error("WAHA media vazio");
    }
    return bytes;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`WAHA media excede ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) {
    throw new Error("WAHA media vazio");
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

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
    async downloadMedia(mediaUrl, maxBytes = MAX_MEDIA_BYTES, fallbackMediaType = DEFAULT_AUDIO_MEDIA_TYPE) {
      const targetUrl = resolveMediaUrl(mediaUrl, config.baseUrl);
      const res = await doFetch(targetUrl, {
        method: "GET",
        headers: { "X-Api-Key": config.apiKey },
        redirect: "error",
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw new Error(`WAHA media ${res.status}`);
      }
      const bytes = await readBoundedBytes(res, maxBytes);
      const mediaType =
        normalizeAudioMediaType(res.headers.get("content-type")) ??
        normalizeAudioMediaType(fallbackMediaType) ??
        DEFAULT_AUDIO_MEDIA_TYPE;
      return { bytes, mediaType };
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

export type IncomingAudio = { url?: string; mediaType: string };

export type IncomingContent =
  | { kind: "text"; text: string }
  | { kind: "location"; location: LatLng }
  | { kind: "audio"; audio: IncomingAudio }
  | { kind: "unsupported" };

/** Mensagem recebida de uma pessoa (não de grupo, canal ou do próprio bot). */
export type IncomingWhatsAppMessage = {
  messageId: string;
  chatId: string;
  content: IncomingContent;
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

function readAudio(payload: Record<string, unknown>): IncomingAudio | undefined {
  if (payload.hasMedia !== true) return undefined;
  const media = asRecord(payload.media);
  const rawMimetype = typeof media?.mimetype === "string" && media.mimetype.trim() ? media.mimetype : undefined;
  const data = asRecord(payload._data);
  const rawType = typeof data?.type === "string" ? data.type.trim().toLowerCase() : undefined;

  let mediaType: string | undefined;
  if (rawMimetype) {
    mediaType = normalizeAudioMediaType(rawMimetype);
  } else if (rawType === "ptt" || rawType === "audio") {
    mediaType = DEFAULT_AUDIO_MEDIA_TYPE;
  }
  if (!mediaType) return undefined;

  const url = typeof media?.url === "string" && media.url.trim() ? media.url.trim() : undefined;
  return url ? { url, mediaType } : { mediaType };
}

function readContent(payload: Record<string, unknown>): IncomingContent {
  const location = readLocation(payload);
  if (location) return { kind: "location", location };
  // Num pin de localização, o `body` do WAHA (engine WEBJS) é a miniatura do mapa em base64, não texto.
  const text = typeof payload.body === "string" && payload.body.trim() ? payload.body.trim() : undefined;
  if (text) return { kind: "text", text };
  const audio = readAudio(payload);
  if (audio) return { kind: "audio", audio };
  return { kind: "unsupported" };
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

  return {
    kind: "message",
    message: {
      messageId: payload.id,
      chatId: payload.from,
      content: readContent(payload),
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
