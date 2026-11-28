import { describe, expect, it, vi } from "vitest";
import { checkBridgeHealth } from "./bridge-health";

const VALID_ENV = {
  AGENT_BRIDGE_URL: "https://bridge.example.ts.net",
  AGENT_BRIDGE_SECRET: "super-secret-value-for-testing-only-1234",
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("checkBridgeHealth", () => {
  it("returns unconfigured when env vars are missing", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const result = await checkBridgeHealth({}, { fetchImpl });

    expect(result).toEqual({ status: "unconfigured" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("returns ok on 200 { ok: true } and sends expected request", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, { ok: true }));
    const result = await checkBridgeHealth(VALID_ENV, { fetchImpl, timeoutMs: 2500 });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
      expect(result.busy).toBeUndefined();
    }

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(VALID_ENV.AGENT_BRIDGE_URL);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      "content-type": "application/json",
      "x-bridge-secret": VALID_ENV.AGENT_BRIDGE_SECRET,
    });
    expect(init?.body).toBe(JSON.stringify({ step: "health" }));
    expect(init?.cache).toBe("no-store");
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("returns ok on 400 { error: 'shape' } for compatibility with already-running bridge", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(400, { error: "shape" }));
    const result = await checkBridgeHealth(VALID_ENV, { fetchImpl });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
      expect(result.busy).toBeUndefined();
    }
  });

  it("returns unreachable on 400 with a different error code", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(400, { error: "body" }));
    const result = await checkBridgeHealth(VALID_ENV, { fetchImpl });

    expect(result.status).toBe("unreachable");
    if (result.status === "unreachable") {
      expect(result.httpStatus).toBe(400);
    }
  });

  it("returns ok with busy: true on 503 { error: 'busy' }", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(503, { error: "busy" }));
    const result = await checkBridgeHealth(VALID_ENV, { fetchImpl });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.busy).toBe(true);
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });

  it("returns unauthorized on 401", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(401, { error: "unauthorized" }));
    const result = await checkBridgeHealth(VALID_ENV, { fetchImpl });

    expect(result.status).toBe("unauthorized");
    if (result.status === "unauthorized") {
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });

  it("returns unreachable with httpStatus on 502", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("Bad Gateway", { status: 502 }));
    const result = await checkBridgeHealth(VALID_ENV, { fetchImpl });

    expect(result.status).toBe("unreachable");
    if (result.status === "unreachable") {
      expect(result.httpStatus).toBe(502);
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });

  it("returns unreachable without httpStatus and leaks no secrets when fetch throws", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error(`connect ECONNREFUSED ${VALID_ENV.AGENT_BRIDGE_URL} ${VALID_ENV.AGENT_BRIDGE_SECRET}`));
    const result = await checkBridgeHealth(VALID_ENV, { fetchImpl });

    expect(result.status).toBe("unreachable");
    if (result.status === "unreachable") {
      expect(result.httpStatus).toBeUndefined();
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    }
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(VALID_ENV.AGENT_BRIDGE_URL);
    expect(serialized).not.toContain(VALID_ENV.AGENT_BRIDGE_SECRET);
  });
});
