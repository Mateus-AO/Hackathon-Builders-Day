import type { EventRecord } from "@/domain/types";
import { redisConfig } from "@/signals/closure-store";

/** Eventos com triagem e decisão. Redis se configurado, para valer em todas as instâncias. */
export type EventStore = {
  list(): Promise<EventRecord[]>;
  get(id: string): Promise<EventRecord | undefined>;
  put(record: EventRecord): Promise<void>;
};

export function createMemoryEventStore(): EventStore {
  const records = new Map<string, EventRecord>();
  return {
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
  return {
    async list() {
      const values = (await command("HVALS", key)) as string[];
      return values.map((v) => JSON.parse(v) as EventRecord);
    },
    async get(id) {
      const value = await command("HGET", key, id);
      return typeof value === "string" ? (JSON.parse(value) as EventRecord) : undefined;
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
