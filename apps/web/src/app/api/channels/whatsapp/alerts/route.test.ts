import { afterEach, describe, expect, it, vi } from "vitest";
import { getSubscriberStore } from "@/lib/channels/whatsapp/subscribers";
import { DELETE } from "./route";

const clear = (headers: Record<string, string> = {}) =>
  DELETE(new Request("http://localhost/api/channels/whatsapp/alerts", { method: "DELETE", headers }));

describe("DELETE /api/channels/whatsapp/alerts", () => {
  afterEach(() => vi.unstubAllEnvs());

  function memoryOnly() {
    vi.stubEnv("KV_REST_API_URL", "");
    vi.stubEnv("KV_REST_API_TOKEN", "");
  }

  it("refuses without a configured token, even with any bearer", async () => {
    memoryOnly();
    vi.stubEnv("ALERTS_TOKEN", "");
    vi.stubEnv("GESTOR_TOKEN", "");
    expect((await clear()).status).toBe(401);
    expect((await clear({ authorization: "Bearer qualquer" })).status).toBe(401);
  });

  it("refuses a wrong token and keeps the subscribers", async () => {
    memoryOnly();
    vi.stubEnv("ALERTS_TOKEN", "alerta");
    await getSubscriberStore().add("553198641824@c.us");
    expect((await clear({ authorization: "Bearer errado" })).status).toBe(401);
    expect(await getSubscriberStore().list()).toContain("553198641824@c.us");
  });

  it("refuses the public GESTOR_TOKEN and keeps the subscribers", async () => {
    memoryOnly();
    vi.stubEnv("ALERTS_TOKEN", "alerta");
    vi.stubEnv("GESTOR_TOKEN", "gestor");
    await getSubscriberStore().add("553198641824@c.us");
    expect((await clear({ authorization: "Bearer gestor" })).status).toBe(401);
    expect(await getSubscriberStore().list()).toContain("553198641824@c.us");
  });

  it("wipes every subscriber with the ALERTS_TOKEN bearer", async () => {
    memoryOnly();
    vi.stubEnv("ALERTS_TOKEN", "alerta");
    await getSubscriberStore().add("553198641824@c.us");
    const res = await clear({ authorization: "Bearer alerta" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cleared: true });
    expect(await getSubscriberStore().list()).toEqual([]);
  });
});
