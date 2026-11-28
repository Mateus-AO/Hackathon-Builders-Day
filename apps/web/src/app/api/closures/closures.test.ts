import { afterEach, describe, expect, it, vi } from "vitest";
import type { Closure } from "@/domain/types";
import { DELETE } from "./[id]/route";
import { GET, POST } from "./route";

const BASE = "http://localhost/api/closures";

const valid = {
  kind: "operator",
  reason: "Rua Visconde de Pirajá fechada por evento",
  modes: ["bus"],
  zone: { center: { lat: -22.9845, lng: -43.205 }, radiusMeters: 150 },
  approvedBy: "operadora.ana",
};

const post = (body: string, headers: Record<string, string> = {}) =>
  POST(new Request(BASE, { method: "POST", headers: { "content-type": "application/json", ...headers }, body }));

async function listed(): Promise<Closure[]> {
  const response = await GET();
  expect(response.status).toBe(200);
  return ((await response.json()) as { closures: Closure[] }).closures;
}

const remove = (id: string, headers: Record<string, string> = {}) =>
  DELETE(new Request(`${BASE}/${id}`, { method: "DELETE", headers }), { params: Promise.resolve({ id }) });

describe("/api/closures", () => {
  it("creates an approved closure and lists it", async () => {
    const response = await post(JSON.stringify(valid));

    expect(response.status).toBe(201);
    const { closure } = (await response.json()) as { closure: Closure };
    expect(closure).toMatchObject({ ...valid, id: expect.any(String), createdAt: expect.any(String) });
    expect(await listed()).toEqual([closure]);
  });

  it.each([
    ["missing reason", { ...valid, reason: undefined }, /reason/],
    ["no zone and no stopIds", { ...valid, zone: undefined }, /zone.*stopIds/],
    ["ends before it starts", { ...valid, startsAt: "2026-11-28T18:00:00-03:00", endsAt: "2026-11-28T17:00:00-03:00" }, /endsAt/],
  ])("rejects a closure off the contract: %s", async (_name, body, message) => {
    const response = await post(JSON.stringify(body));

    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toMatch(message);
  });

  it("rejects a body that is not JSON", async () => {
    const response = await post("{ reason: oops");

    expect(response.status).toBe(400);
  });

  it("removes a closure so routing can use the segments again", async () => {
    const { closure } = (await (await post(JSON.stringify(valid))).json()) as { closure: Closure };

    expect((await remove(closure.id)).status).toBe(204);
    expect((await listed()).map(({ id }) => id)).not.toContain(closure.id);
    expect((await remove(closure.id)).status).toBe(404);
  });

  it("filters expired closures out of GET while keeping active and upcoming closures", async () => {
    const nowMs = Date.now();
    const iso = (offsetMinutes: number) => new Date(nowMs + offsetMinutes * 60_000).toISOString();

    const createdIds: string[] = [];
    const create = async (payload: Record<string, unknown>): Promise<Closure> => {
      const response = await post(JSON.stringify(payload));
      expect(response.status).toBe(201);
      const { closure } = (await response.json()) as { closure: Closure };
      createdIds.push(closure.id);
      return closure;
    };

    try {
      const expired = await create({
        ...valid,
        kind: "planned",
        reason: "Interdição já encerrada",
        startsAt: iso(-120),
        endsAt: iso(-5),
      });
      const activeWindow = await create({
        ...valid,
        kind: "planned",
        reason: "Interdição em andamento",
        startsAt: iso(-30),
        endsAt: iso(60),
      });
      const upcoming = await create({
        ...valid,
        kind: "planned",
        reason: "Interdição futura agendada",
        startsAt: iso(120),
        endsAt: iso(240),
      });

      const returnedIds = (await listed()).map(({ id }) => id);
      expect(returnedIds).not.toContain(expired.id);
      expect(returnedIds).toContain(activeWindow.id);
      expect(returnedIds).toContain(upcoming.id);
    } finally {
      for (const id of createdIds) {
        await remove(id);
      }
    }
  });

  describe("with GESTOR_TOKEN set", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("rejects writes without the right Bearer token", async () => {
      vi.stubEnv("GESTOR_TOKEN", "segredo");

      expect((await post(JSON.stringify(valid))).status).toBe(401);
      expect((await post(JSON.stringify(valid), { authorization: "Bearer errado" })).status).toBe(401);
      expect((await remove("qualquer")).status).toBe(401);
    });

    it("accepts writes with the right Bearer token", async () => {
      vi.stubEnv("GESTOR_TOKEN", "segredo");
      const auth = { authorization: "Bearer segredo" };

      const response = await post(JSON.stringify(valid), auth);
      expect(response.status).toBe(201);
      const { closure } = (await response.json()) as { closure: Closure };
      expect((await remove(closure.id, auth)).status).toBe(204);
    });
  });

  it("refuses writes on a deploy that has no GESTOR_TOKEN", async () => {
    vi.stubEnv("VERCEL", "1");
    try {
      expect((await post(JSON.stringify(valid))).status).toBe(401);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
