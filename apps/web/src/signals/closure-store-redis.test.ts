import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NewClosure } from "@/domain/types";
import { getClosureStore } from "./closure-store";
import { createRedisClosureStore } from "./closure-store-redis";

const TOKEN = "segredo";

const closure: NewClosure = {
  kind: "operator",
  reason: "Rua do Riachuelo fechada por obra",
  modes: ["bus"],
  zone: { center: { lat: -22.9139, lng: -43.185 }, radiusMeters: 150 },
};

let server: Server | undefined;
/** Comandos que o Upstash falso recebeu, na ordem. */
let commands: string[] = [];
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  commands = [];
  vi.useRealTimers();
});

type Reply = { status?: number; body: unknown };

/** Upstash falso: HSET/HGETALL/HDEL num Map, conferindo o bearer token. */
async function fakeUpstash(override?: () => Reply): Promise<string> {
  const hashes = new Map<string, Map<string, string>>();
  const run = ([command, key, ...args]: string[]): unknown => {
    commands.push(command!);
    const hash = hashes.get(key!) ?? new Map<string, string>();
    hashes.set(key!, hash);
    if (command === "HSET") {
      hash.set(args[0]!, args[1]!);
      return 1;
    }
    if (command === "HGETALL") return [...hash].flat();
    if (command === "HDEL") return hash.delete(args[0]!) ? 1 : 0;
    throw new Error(`comando inesperado ${command}`);
  };

  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const reply: Reply =
        override?.() ??
        (req.headers.authorization === `Bearer ${TOKEN}`
          ? { body: { result: run(JSON.parse(body)) } }
          : { status: 401, body: { error: "Unauthorized" } });
      res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("Redis ClosureStore (Upstash REST)", () => {
  it("lists a closure after adding it, with id and createdAt", async () => {
    const store = createRedisClosureStore({ url: await fakeUpstash(), token: TOKEN });

    const added = await store.add(closure);

    expect(added).toEqual({ ...closure, id: expect.any(String), createdAt: expect.any(String) });
    expect(await store.list()).toEqual([added]);
  });

  it("removes a closure once", async () => {
    const store = createRedisClosureStore({ url: await fakeUpstash(), token: TOKEN });
    const { id } = await store.add(closure);

    expect(await store.remove(id)).toBe(true);
    expect(await store.remove(id)).toBe(false);
    expect(await store.list()).toEqual([]);
  });

  it.each([
    ["HTTP error", { status: 500, body: { error: "boom" } }],
    ["error body", { body: { error: "WRONGTYPE" } }],
    ["garbage value", { body: { result: ["abc", "{não é json"] } }],
    ["JSON that is not a closure", { body: { result: ["abc", JSON.stringify({ kind: "operator" })] } }],
  ])("rejects instead of dropping closures: %s", async (_name, reply) => {
    const store = createRedisClosureStore({ url: await fakeUpstash(() => reply), token: TOKEN });

    await expect(store.list()).rejects.toThrow();
  });

  it("rejects a wrong token", async () => {
    const store = createRedisClosureStore({ url: await fakeUpstash(), token: "errado" });

    await expect(store.list()).rejects.toThrow("401");
  });
});

describe("getClosureStore", () => {
  it("uses Redis when the Vercel KV variables are set", async () => {
    const url = await fakeUpstash();
    const added = await getClosureStore({ KV_REST_API_URL: url, KV_REST_API_TOKEN: TOKEN }).add(closure);

    expect(await createRedisClosureStore({ url, token: TOKEN }).list()).toEqual([added]);
  });

  it("uses Redis with the Upstash variable names too", async () => {
    const url = await fakeUpstash();
    const added = await getClosureStore({ UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: TOKEN }).add(closure);

    expect(await createRedisClosureStore({ url, token: TOKEN }).list()).toEqual([added]);
  });

  it("falls back to one in-memory store per process without Redis", async () => {
    const added = await getClosureStore({ KV_REST_API_URL: " ", KV_REST_API_TOKEN: TOKEN }).add(closure);

    expect(await getClosureStore({}).list()).toContainEqual(added);
  });

  it("reads Redis once for a burst of lists, and again after a local change", async () => {
    const store = getClosureStore({ KV_REST_API_URL: await fakeUpstash(), KV_REST_API_TOKEN: TOKEN });

    await store.list();
    await store.list();
    const added = await store.add(closure);

    expect(await store.list()).toEqual([added]);
    expect(commands.filter((command) => command === "HGETALL")).toHaveLength(2);
  });

  it("reads Redis again once the cache window passes, to see other instances' approvals", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const store = getClosureStore({ KV_REST_API_URL: await fakeUpstash(), KV_REST_API_TOKEN: TOKEN });

    await store.list();
    vi.setSystemTime(Date.now() + 5_000);
    await store.list();

    expect(commands.filter((command) => command === "HGETALL")).toHaveLength(2);
  });
});
