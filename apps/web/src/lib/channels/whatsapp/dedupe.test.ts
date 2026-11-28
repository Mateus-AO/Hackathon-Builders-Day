import { describe, expect, it } from "vitest";
import { createMemoryDeduper, createRedisDeduper } from "./dedupe";

const redis = { url: "https://redis.test/", token: "t" };
const silent = () => {};

function fakeRedis(handler: (command: unknown[]) => Response | Promise<Response>) {
  const calls: { url: string; auth: string | null; command: unknown[] }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const command = JSON.parse(String(init?.body)) as unknown[];
    calls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), command });
    return handler(command);
  };
  return { fetch, calls };
}

describe("message dedupe", () => {
  it("in memory, accepts an ID once and forgets the oldest above the limit", async () => {
    const isFirst = createMemoryDeduper(2);
    expect(await isFirst("a")).toBe(true);
    expect(await isFirst("a")).toBe(false);
    await isFirst("b");
    await isFirst("c");
    expect(await isFirst("a")).toBe(true);
  });

  it("in Redis, uses SET NX with a TTL so every Vercel instance agrees", async () => {
    const keys = new Set<string>();
    const { fetch, calls } = fakeRedis((command) => {
      const key = String(command[1]);
      const fresh = !keys.has(key);
      keys.add(key);
      return Response.json({ result: fresh ? "OK" : null });
    });
    // Duas instâncias, cada uma com a sua memória, dividindo o mesmo Redis.
    const instanceA = createRedisDeduper(redis, createMemoryDeduper(), fetch, silent);
    const instanceB = createRedisDeduper(redis, createMemoryDeduper(), fetch, silent);

    expect(await instanceA("msg_1")).toBe(true);
    expect(await instanceB("msg_1")).toBe(false);
    expect(calls[0]).toEqual({
      url: "https://redis.test",
      auth: "Bearer t",
      command: ["SET", "whatsapp:msg:msg_1", "1", "EX", 86400, "NX"],
    });
  });

  it.each([
    ["an HTTP error", () => new Response("down", { status: 500 })],
    ["a command error", () => Response.json({ error: "WRONGPASS" })],
    [
      "a network failure",
      () => {
        throw new TypeError("fetch failed");
      },
    ],
  ])("falls back to the instance memory on %s, never dropping a first message", async (_label, handler) => {
    const { fetch } = fakeRedis(handler);
    const isFirst = createRedisDeduper(redis, createMemoryDeduper(), fetch, silent);
    expect(await isFirst("msg_1")).toBe(true);
    expect(await isFirst("msg_1")).toBe(false);
  });
});
