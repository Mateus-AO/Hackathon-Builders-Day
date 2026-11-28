import type { Closure } from "@/domain/types";
import type { ClosureStore } from "./closure-store";

/** Abaixo do 1,5 s de `getSignals`, que espera a lista de interdições. */
const TIMEOUT_MS = 1000;

export type RedisClosureStoreOptions = { url: string; token: string; key?: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Interdições num hash do Redis (campo `id` → JSON), pela API REST do Upstash.
 * Qualquer falha rejeita: perder uma interdição em silêncio mandaria passageiro para via fechada.
 */
export function createRedisClosureStore({ url, token, key = "closures" }: RedisClosureStoreOptions): ClosureStore {
  async function command(...args: string[]): Promise<unknown> {
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`Redis de interdições respondeu ${response.status}`);
    const body: unknown = await response.json();
    if (!isRecord(body) || "error" in body) {
      throw new Error(`Redis de interdições recusou ${args[0]}: ${isRecord(body) ? String(body.error) : "resposta inválida"}`);
    }
    return body.result;
  }

  return {
    async list() {
      const flat = await command("HGETALL", key);
      if (!Array.isArray(flat)) throw new Error("Redis de interdições devolveu HGETALL fora do formato");
      const closures: Closure[] = [];
      for (let i = 0; i < flat.length; i += 2) {
        try {
          closures.push(JSON.parse(String(flat[i + 1])) as Closure);
        } catch {
          throw new Error(`Interdição ${String(flat[i])} corrompida no Redis`);
        }
      }
      return closures;
    },
    async add(input) {
      const closure: Closure = { ...input, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
      await command("HSET", key, closure.id, JSON.stringify(closure));
      return closure;
    },
    async remove(id) {
      return (await command("HDEL", key, id)) === 1;
    },
  };
}
