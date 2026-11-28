import { describe, expect, it } from "vitest";
import type { ChatResponse } from "@/domain/types";
import { POST } from "./route";

let ip = 0;
function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": `10.0.0.${++ip}`, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

describe("POST /api/chat", () => {
  it("plans real routes end to end in demo mode", async () => {
    const response = await post({ channel: "web", userId: "e2e", text: "quero ir da Tijuca pra Lapa" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as ChatResponse;
    expect(body.status).toBe("routes");
    expect(body.routes.length).toBeGreaterThan(0);
    expect(body.sources.agent).toBe("demo");
  });

  it("rejects invalid JSON and bodies out of shape with 400", async () => {
    expect((await post("{nope")).status).toBe(400);
    expect((await post({ channel: "web", text: "oi" })).status).toBe(400);
    expect((await post({ channel: "web", userId: "a b<script>", text: "oi" })).status).toBe(400);
  });

  it("refuses the whatsapp channel over HTTP", async () => {
    expect((await post({ channel: "whatsapp", userId: "5521999999999", text: "oi" })).status).toBe(400);
  });

  it("rejects text over 500 characters and bodies over 4 KB with 413", async () => {
    expect((await post({ channel: "web", userId: "big", text: "a".repeat(501) })).status).toBe(413);
    expect((await post({ channel: "web", userId: "big", text: "oi", pad: "x".repeat(5000) })).status).toBe(413);
  });

  it("limits each IP to 10 messages a minute", async () => {
    const headers = { "x-real-ip": "203.0.113.7" };
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await post({ channel: "web", userId: `ip-${i}`, text: "oi" }, headers)).status);
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("limits each userId to 10 messages a minute across IPs", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await post({ channel: "web", userId: "same-user", text: "oi" })).status);
    expect(statuses[10]).toBe(429);
  });
});
