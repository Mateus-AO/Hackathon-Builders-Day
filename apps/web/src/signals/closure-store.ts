import type { Closure, NewClosure } from "@/domain/types";
import { createRedisClosureStore } from "./closure-store-redis";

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
      const closure: Closure = { ...input, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
      closures.set(closure.id, closure);
      return closure;
    },
    async remove(id) {
      return closures.delete(id);
    },
  };
}

// Um por processo: em dev, a API do Gestor Público e o roteamento enxergam o mesmo store.
let processStore: ClosureStore | undefined;
const redisStores = new Map<string, ClosureStore>();

/** Nomes da integração Upstash na Vercel (`KV_*`) ou do próprio Upstash. */
function redisConfig(env: Record<string, string | undefined>): { url: string; token: string } | undefined {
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
    processStore ??= createMemoryClosureStore();
    return processStore;
  }
  const cacheKey = `${redis.url} ${redis.token}`;
  let store = redisStores.get(cacheKey);
  if (!store) {
    store = createRedisClosureStore(redis);
    redisStores.set(cacheKey, store);
  }
  return store;
}
