import { redisConfig } from "@/signals/closure-store";
import { draftSchema, type Draft } from "./schema";

/**
 * Estado do chat que precisa valer entre instâncias da Vercel: a conversa em
 * andamento e os contadores do limite de requisições. Redis (Upstash REST) se
 * configurado; senão, memória do processo.
 */
export type ChatStore = {
  /** `undefined` se não há conversa ou se o store falhou (a conversa segue sem memória). */
  getDraft(key: string): Promise<Draft | undefined>;
  setDraft(key: string, draft: Draft | undefined): Promise<void>;
  /** Soma 1 no contador da janela e devolve o total. */
  hit(key: string, windowSeconds: number): Promise<number>;
};

const DRAFT_TTL_SECONDS = 30 * 60;
const TIMEOUT_MS = 800;

type Pipeline = (commands: (string | number)[][]) => Promise<unknown[]>;

function redisPipeline(url: string, token: string): Pipeline {
  return async (commands) => {
    const response = await fetch(`${url.replace(/\/$/, "")}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`Redis do chat respondeu ${response.status}`);
    const body: unknown = await response.json();
    if (!Array.isArray(body)) throw new Error("Redis do chat devolveu pipeline fora do formato");
    return body.map((entry) => {
      if (entry && typeof entry === "object" && "error" in entry) throw new Error("Redis do chat recusou um comando");
      return (entry as { result?: unknown })?.result;
    });
  };
}

function parseDraft(raw: unknown): Draft | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const parsed = draftSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function createRedisChatStore(url: string, token: string, warn = console.warn): ChatStore {
  const run = redisPipeline(url, token);
  return {
    async getDraft(key) {
      try {
        const [raw] = await run([["GET", `chat:draft:${key}`]]);
        return parseDraft(raw);
      } catch (error) {
        warn("Conversa do chat indisponível no Redis; seguindo sem memória", error instanceof Error ? error.message : "");
        return undefined;
      }
    },
    async setDraft(key, draft) {
      try {
        await run(
          draft
            ? [["SET", `chat:draft:${key}`, JSON.stringify(draft), "EX", DRAFT_TTL_SECONDS]]
            : [["DEL", `chat:draft:${key}`]],
        );
      } catch (error) {
        warn("Não salvei a conversa do chat no Redis", error instanceof Error ? error.message : "");
      }
    },
    async hit(key, windowSeconds) {
      const bucket = `chat:rl:${key}:${Math.floor(Date.now() / 1000 / windowSeconds)}`;
      const [count] = await run([
        ["INCR", bucket],
        ["EXPIRE", bucket, windowSeconds],
      ]);
      return Number(count);
    },
  };
}

export function createMemoryChatStore(): ChatStore {
  const drafts = new Map<string, { draft: Draft; expiresAt: number }>();
  const counters = new Map<string, { count: number; expiresAt: number }>();
  return {
    async getDraft(key) {
      const entry = drafts.get(key);
      if (!entry || entry.expiresAt < Date.now()) return undefined;
      return entry.draft;
    },
    async setDraft(key, draft) {
      if (draft) drafts.set(key, { draft, expiresAt: Date.now() + DRAFT_TTL_SECONDS * 1000 });
      else drafts.delete(key);
    },
    async hit(key, windowSeconds) {
      const bucket = `${key}:${Math.floor(Date.now() / 1000 / windowSeconds)}`;
      const now = Date.now();
      if (counters.size > 10_000) {
        for (const [k, v] of counters) if (v.expiresAt < now) counters.delete(k);
      }
      const entry = counters.get(bucket) ?? { count: 0, expiresAt: now + windowSeconds * 1000 };
      entry.count++;
      counters.set(bucket, entry);
      return entry.count;
    },
  };
}

/** Redis com reserva em memória: se o Redis falha, o contador vale só nesta instância. */
function withMemoryFallback(primary: ChatStore, fallback: ChatStore): ChatStore {
  return {
    getDraft: (key) => primary.getDraft(key),
    setDraft: (key, draft) => primary.setDraft(key, draft),
    async hit(key, windowSeconds) {
      try {
        return await primary.hit(key, windowSeconds);
      } catch {
        return fallback.hit(key, windowSeconds);
      }
    },
  };
}

let memory: ChatStore | undefined;

export function getChatStore(env: Record<string, string | undefined> = process.env): ChatStore {
  memory ??= createMemoryChatStore();
  const redis = redisConfig(env);
  return redis ? withMemoryFallback(createRedisChatStore(redis.url, redis.token), memory) : memory;
}
