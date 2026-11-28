import { describe, expect, it } from "vitest";
import { createMemorySubscriberStore, createRedisSubscriberStore, SUBSCRIBERS_KEY } from "./subscribers";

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

describe("WhatsApp subscriber store", () => {
  it("in memory, stores unique trimmed chat IDs and evicts the oldest above the limit", async () => {
    const store = createMemorySubscriberStore(2);
    await store.add(" 5521911111111@c.us ");
    await store.add("5521911111111@c.us");
    await store.add("   ");
    await store.add("5521922222222@c.us");
    await store.add("5521933333333@c.us");

    expect(await store.list()).toEqual(["5521922222222@c.us", "5521933333333@c.us"]);
  });

  it("in Redis, shares subscribers across instances via SADD and SMEMBERS", async () => {
    const members = new Set<string>();
    const { fetch, calls } = fakeRedis((command) => {
      if (command[0] === "SADD") {
        members.add(String(command[2]));
        return Response.json({ result: 1 });
      }
      if (command[0] === "SMEMBERS") {
        return Response.json({ result: [...members] });
      }
      return Response.json({ error: "unexpected command" });
    });

    const instanceA = createRedisSubscriberStore(redis, createMemorySubscriberStore(), fetch, silent);
    const instanceB = createRedisSubscriberStore(redis, createMemorySubscriberStore(), fetch, silent);

    await instanceA.add("5521911111111@c.us");
    await instanceB.add("553198641824@c.us");

    expect(await instanceA.list()).toEqual(["5521911111111@c.us", "553198641824@c.us"]);
    expect(calls[0]).toEqual({
      url: "https://redis.test",
      auth: "Bearer t",
      command: ["SADD", SUBSCRIBERS_KEY, "5521911111111@c.us"],
    });
    expect(calls[2]).toEqual({
      url: "https://redis.test",
      auth: "Bearer t",
      command: ["SMEMBERS", SUBSCRIBERS_KEY],
    });
  });

  it.each([
    ["an HTTP error", () => new Response("down", { status: 500 })],
    ["a command error", () => Response.json({ error: "WRONGPASS" })],
    ["a non-array SMEMBERS response", () => Response.json({ result: "unexpected" })],
    [
      "a network failure",
      () => {
        throw new TypeError("fetch failed");
      },
    ],
  ])("falls back to instance memory on %s without throwing", async (_label, handler) => {
    const { fetch } = fakeRedis(handler);
    const store = createRedisSubscriberStore(redis, createMemorySubscriberStore(), fetch, silent);

    await store.add("553198641824@c.us");
    expect(await store.list()).toEqual(["553198641824@c.us"]);
  });

  it("in memory, removes one chat and clears all", async () => {
    const store = createMemorySubscriberStore();
    await store.add("5521911111111@c.us");
    await store.add("5521922222222@c.us");
    await store.add("5521933333333@c.us");

    await store.remove(" 5521922222222@c.us ");
    expect(await store.list()).toEqual(["5521911111111@c.us", "5521933333333@c.us"]);

    await store.clear();
    expect(await store.list()).toEqual([]);
  });

  it("in Redis, opts out with SREM and wipes the set with DEL", async () => {
    const members = new Set<string>();
    const { fetch, calls } = fakeRedis((command) => {
      const [name, , member] = command.map(String);
      if (name === "SADD") members.add(member!);
      else if (name === "SREM") members.delete(member!);
      else if (name === "DEL") members.clear();
      else if (name === "SMEMBERS") return Response.json({ result: [...members] });
      else return Response.json({ error: "unexpected command" });
      return Response.json({ result: 1 });
    });
    const instanceA = createRedisSubscriberStore(redis, createMemorySubscriberStore(), fetch, silent);
    const instanceB = createRedisSubscriberStore(redis, createMemorySubscriberStore(), fetch, silent);

    await instanceA.add("5521911111111@c.us");
    await instanceA.add("5521922222222@c.us");
    await instanceB.remove("5521911111111@c.us");
    expect(await instanceA.list()).toEqual(["5521922222222@c.us"]);

    await instanceB.clear();
    expect(await instanceA.list()).toEqual([]);
    expect(calls.map((c) => c.command)).toContainEqual(["SREM", SUBSCRIBERS_KEY, "5521911111111@c.us"]);
    expect(calls.map((c) => c.command)).toContainEqual(["DEL", SUBSCRIBERS_KEY]);
  });

  it("in Redis, throws when remove or clear fail, so an opt-out is never silently lost", async () => {
    const { fetch } = fakeRedis(() => new Response("down", { status: 500 }));
    const store = createRedisSubscriberStore(redis, createMemorySubscriberStore(), fetch, silent);

    await expect(store.remove("553198641824@c.us")).rejects.toThrow("Redis respondeu 500");
    await expect(store.clear()).rejects.toThrow("Redis respondeu 500");
  });
});
