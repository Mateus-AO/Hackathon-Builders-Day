import { redisConfig } from "@/signals/closure-store";

/** Chats de WhatsApp que pediram alertas proativos (mandaram `avisar`) e ainda não mandaram `parar`. */
export type SubscriberStore = {
  /** Falha no Redis cai para a memória da instância sem erro. */
  add(chatId: string): Promise<void>;
  /** Falha no Redis lança erro: quem pediu `parar` precisa saber se ainda vai receber alertas. */
  remove(chatId: string): Promise<void>;
  list(): Promise<string[]>;
  /** Apaga todos os inscritos; falha no Redis lança erro. */
  clear(): Promise<void>;
};

export const SUBSCRIBERS_KEY = "whatsapp:subscribers";

const TIMEOUT_MS = 800;
const MAX_SUBSCRIBERS = 500;

function normalizeChatId(chatId: string): string | undefined {
  const trimmed = chatId.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Só vale nesta instância; esquece os chats mais antigos acima do limite. */
export function createMemorySubscriberStore(max = MAX_SUBSCRIBERS): SubscriberStore {
  const chats = new Set<string>();
  return {
    async add(chatId) {
      const normalized = normalizeChatId(chatId);
      if (!normalized) return;
      chats.add(normalized);
      for (const oldest of chats) {
        if (chats.size <= max) break;
        chats.delete(oldest);
      }
    },
    async remove(chatId) {
      const normalized = normalizeChatId(chatId);
      if (normalized) chats.delete(normalized);
    },
    async list() {
      return [...chats];
    },
    async clear() {
      chats.clear();
    },
  };
}

function parseRedisBody(value: unknown): { result?: unknown; error?: unknown } {
  if (typeof value !== "object" || value === null) {
    throw new Error("Redis devolveu resposta fora do formato");
  }
  return value as { result?: unknown; error?: unknown };
}

/**
 * Vale entre instâncias da Vercel: conjunto `whatsapp:subscribers` no Upstash (REST).
 * Se o Redis falha, cai para a memória desta instância sem travar o webhook nem os alertas.
 */
export function createRedisSubscriberStore(
  config: { url: string; token: string },
  fallback: SubscriberStore,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  warn: (...args: unknown[]) => void = console.warn,
): SubscriberStore {
  const url = config.url.replace(/\/+$/, "");

  async function runCommand(command: readonly string[]): Promise<unknown> {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`Redis respondeu ${response.status}`);
    const body = parseRedisBody(await response.json());
    if (body.error !== undefined) throw new Error(`Redis recusou ${command[0] ?? "comando"}`);
    return body.result;
  }

  return {
    async add(chatId) {
      const normalized = normalizeChatId(chatId);
      if (!normalized) return;
      await fallback.add(normalized);
      try {
        await runCommand(["SADD", SUBSCRIBERS_KEY, normalized]);
      } catch (error) {
        warn(
          "[whatsapp] falha ao registrar inscrito no Redis; mantendo só na memória",
          error instanceof Error ? error.message : "",
        );
      }
    },
    async remove(chatId) {
      const normalized = normalizeChatId(chatId);
      if (!normalized) return;
      await fallback.remove(normalized);
      await runCommand(["SREM", SUBSCRIBERS_KEY, normalized]);
    },
    async list() {
      try {
        const result = await runCommand(["SMEMBERS", SUBSCRIBERS_KEY]);
        if (!Array.isArray(result)) throw new Error("SMEMBERS não devolveu lista");
        const fromRedis = result
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean);
        return [...new Set(fromRedis)];
      } catch (error) {
        warn(
          "[whatsapp] falha ao listar inscritos no Redis; usando memória da instância",
          error instanceof Error ? error.message : "",
        );
        return fallback.list();
      }
    },
    async clear() {
      await fallback.clear();
      await runCommand(["DEL", SUBSCRIBERS_KEY]);
    },
  };
}

let memory: SubscriberStore | undefined;

/** Redis (`KV_REST_API_URL`/`KV_REST_API_TOKEN`) se configurado; senão, memória da instância. */
export function getSubscriberStore(env: Record<string, string | undefined> = process.env): SubscriberStore {
  memory ??= createMemorySubscriberStore();
  const redis = redisConfig(env);
  return redis ? createRedisSubscriberStore(redis, memory) : memory;
}
