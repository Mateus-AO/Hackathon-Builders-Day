import type { EventRecord } from "@/domain/types";
import { redisConfig } from "@/signals/closure-store";

/** Eventos com triagem e decisão. Redis se configurado, para valer em todas as instâncias. */
export type EventStore = {
  list(): Promise<EventRecord[]>;
  get(id: string): Promise<EventRecord | undefined>;
  put(record: EventRecord): Promise<void>;
  /** Grava só se o evento é novo; devolve o que ficou gravado, para não apagar uma decisão. */
  create(record: EventRecord): Promise<EventRecord>;
  /** Reserva a decisão do evento. `false`: outro pedido já está decidindo ou decidiu. */
  claim(id: string): Promise<boolean>;
  release(id: string): Promise<void>;
};

export function createMemoryEventStore(): EventStore {
  const records = new Map<string, EventRecord>();
  const claims = new Set<string>();
  return {
    create: async (record) => {
      const stored = records.get(record.event.id);
      if (stored) return stored;
      records.set(record.event.id, record);
      return record;
    },
    claim: async (id) => !claims.has(id) && Boolean(claims.add(id)),
    release: async (id) => void claims.delete(id),
    list: async () => [...records.values()],
    get: async (id) => records.get(id),
    put: async (record) => void records.set(record.event.id, record),
  };
}

function createRedisEventStore(url: string, token: string, key = "events"): EventStore {
  async function command(...args: string[]): Promise<unknown> {
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(2000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`Redis de eventos respondeu ${response.status}`);
    const body = (await response.json()) as { result?: unknown; error?: unknown };
    if (body.error) throw new Error("Redis de eventos recusou o comando");
    return body.result;
  }
  async function get(id: string) {
    const value = await command("HGET", key, id);
    return typeof value === "string" ? (JSON.parse(value) as EventRecord) : undefined;
  }
  return {
    get,
    async create(record) {
      if ((await command("HSETNX", key, record.event.id, JSON.stringify(record))) === 1) return record;
      return (await get(record.event.id)) ?? record;
    },
    // Expira para um pedido que morreu no meio não travar o evento.
    claim: async (id) => (await command("SET", `${key}:claim:${id}`, "1", "NX", "EX", "60")) === "OK",
    release: async (id) => void (await command("DEL", `${key}:claim:${id}`)),
    async list() {
      const values = (await command("HVALS", key)) as string[];
      return values.map((v) => JSON.parse(v) as EventRecord);
    },
    async put(record) {
      await command("HSET", key, record.event.id, JSON.stringify(record));
    },
  };
}

let memory: EventStore | undefined;

export function getEventStore(env: Record<string, string | undefined> = process.env): EventStore {
  const redis = redisConfig(env);
  if (redis) return createRedisEventStore(redis.url, redis.token);
  return (memory ??= createMemoryEventStore());
}
