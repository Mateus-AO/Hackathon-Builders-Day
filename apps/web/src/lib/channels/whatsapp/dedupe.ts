import { redisConfig } from "@/signals/closure-store";

/** `true` na primeira entrega do ID; `false` se o WAHA está reenviando uma mensagem já respondida. */
export type MessageDeduper = (messageId: string) => Promise<boolean>;

const TTL_SECONDS = 24 * 3600;
const TIMEOUT_MS = 800;
const MAX_REMEMBERED = 1000;

/** Só vale nesta instância; esquece os IDs mais antigos acima do limite. */
export function createMemoryDeduper(max = MAX_REMEMBERED): MessageDeduper {
  const seen = new Set<string>();
  return async (messageId) => {
    if (seen.has(messageId)) return false;
    seen.add(messageId);
    for (const oldest of seen) {
      if (seen.size <= max) break;
      seen.delete(oldest);
    }
    return true;
  };
}

/**
 * Vale entre instâncias da Vercel: `SET whatsapp:msg:<id> 1 EX <ttl> NX` no Upstash (REST).
 * Se o Redis falha, decide pela memória desta instância: no pior caso responde duas vezes,
 * nunca deixa o passageiro sem resposta.
 */
export function createRedisDeduper(
  config: { url: string; token: string },
  fallback: MessageDeduper,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  warn: (...args: unknown[]) => void = console.warn,
): MessageDeduper {
  const url = config.url.replace(/\/+$/, "");
  return async (messageId) => {
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
        body: JSON.stringify(["SET", `whatsapp:msg:${messageId}`, "1", "EX", TTL_SECONDS, "NX"]),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`Redis respondeu ${response.status}`);
      const body = (await response.json()) as { result?: unknown; error?: unknown };
      if (body.error !== undefined) throw new Error("Redis recusou o SET");
      // Mantém a memória em dia, para um tropeço do Redis depois não responder de novo.
      await fallback(messageId);
      // "OK": gravou agora, é a primeira entrega. null: a chave já existia.
      return body.result !== null;
    } catch (error) {
      warn("[whatsapp] dedupe no Redis falhou; usando a memória da instância", error instanceof Error ? error.message : "");
      return fallback(messageId);
    }
  };
}

let memory: MessageDeduper | undefined;

/** Redis (`KV_REST_API_URL`/`KV_REST_API_TOKEN`) se configurado; senão, memória da instância. */
export function getMessageDeduper(env: Record<string, string | undefined> = process.env): MessageDeduper {
  memory ??= createMemoryDeduper();
  const redis = redisConfig(env);
  return redis ? createRedisDeduper(redis, memory) : memory;
}
