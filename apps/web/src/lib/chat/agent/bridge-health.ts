import { bridgeConfig } from "./bridge";

export type BridgeHealthResult =
  | { status: "unconfigured" }
  | { status: "ok"; latencyMs: number; busy?: boolean }
  | { status: "unauthorized"; latencyMs: number }
  | { status: "unreachable"; latencyMs: number; httpStatus?: number };

const DEFAULT_TIMEOUT_MS = 4_000;

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object" && "error" in body && typeof body.error === "string") {
      return body.error;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export async function checkBridgeHealth(
  env: Record<string, string | undefined>,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<BridgeHealthResult> {
  const config = bridgeConfig(env);
  if (!config) return { status: "unconfigured" };

  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const began = Date.now();

  let response: Response;
  try {
    response = await fetchImpl(config.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-bridge-secret": config.secret,
      },
      body: JSON.stringify({ step: "health" }),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
      redirect: "error",
    });
  } catch {
    return { status: "unreachable", latencyMs: Math.max(0, Date.now() - began) };
  }

  const latencyMs = Math.max(0, Date.now() - began);

  if (response.status === 200) return { status: "ok", latencyMs };
  if (response.status === 401) return { status: "unauthorized", latencyMs };

  if (response.status === 400) {
    const errorCode = await readErrorCode(response);
    if (errorCode === "shape") return { status: "ok", latencyMs };
  }

  if (response.status === 503) {
    const errorCode = await readErrorCode(response);
    if (errorCode === "busy") return { status: "ok", latencyMs, busy: true };
  }

  return { status: "unreachable", latencyMs, httpStatus: response.status };
}
