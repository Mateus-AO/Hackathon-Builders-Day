import type { Closure, NewClosure } from "@/domain/types";
import { createRedisClosureStore } from "./closure-store-redis";
import { createClosure } from "./closures";

/** Interdições ativas, compartilhadas entre a API do Gestor Público e o roteamento. */
export type ClosureStore = {
  list(): Promise<Closure[]>;
  add(closure: NewClosure): Promise<Closure>;
  /** `false` se não havia interdição com esse `id`. */
  remove(id: string): Promise<boolean>;
};

export function createMemoryClosureStore(): ClosureStore {
  const closures = new Map<string, Closure>();
  return {
    async list() {
      return [...closures.values()];
    },
    async add(input) {
      const closure = createClosure(input);
      closures.set(closure.id, closure);
      return closure;
    },
    async remove(id) {
      return closures.delete(id);
    },
  };
}

/**
 * Uma consulta de rota chama `getSignals` até 4 vezes: reaproveita a lista por
 * `ttlMs`, para não ir ao Redis a cada vez. Mudança feita por este processo limpa
 * na hora; aprovação vinda de outra instância aparece em até `ttlMs`.
 */
export function createCachedClosureStore(store: ClosureStore, ttlMs: number): ClosureStore {
  let cached: { closures: Closure[]; expiresAt: number } | undefined;
  return {
    async list() {
      if (cached && Date.now() < cached.expiresAt) return [...cached.closures];
      const closures = await store.list();
      cached = { closures, expiresAt: Date.now() + ttlMs };
      return [...closures];
    },
    async add(input) {
      cached = undefined;
      return store.add(input);
    },
    async remove(id) {
      cached = undefined;
      return store.remove(id);
    },
  };
}

const REDIS_CACHE_TTL_MS = 1000;

// Um por processo: em dev, a API do Gestor Público e o roteamento enxergam o mesmo store.
let memoryStore: ClosureStore | undefined;
let redisStore: { configKey: string; store: ClosureStore } | undefined;

/** Nomes da integração Upstash na Vercel (`KV_*`) ou do próprio Upstash. */
export function redisConfig(env: Record<string, string | undefined>): { url: string; token: string } | undefined {
  for (const [urlVar, tokenVar] of [
    ["KV_REST_API_URL", "KV_REST_API_TOKEN"],
    ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
  ] as const) {
    const url = env[urlVar]?.trim();
    const token = env[tokenVar]?.trim();
    if (url && token) return { url, token };
  }
  return undefined;
}

/**
 * Store das interdições do deploy: Redis se configurado, para valer em todas as
 * instâncias da Vercel. Sem Redis, fica em memória e só vale na instância que
 * recebeu a aprovação.
 */
export function getClosureStore(env: Record<string, string | undefined> = process.env): ClosureStore {
  const redis = redisConfig(env);
  if (!redis) {
    memoryStore ??= createMemoryClosureStore();
    return memoryStore;
  }
  const configKey = `${redis.url} ${redis.token}`;
  if (redisStore?.configKey !== configKey) {
    redisStore = { configKey, store: createCachedClosureStore(createRedisClosureStore(redis), REDIS_CACHE_TTL_MS) };
  }
  return redisStore.store;
}
