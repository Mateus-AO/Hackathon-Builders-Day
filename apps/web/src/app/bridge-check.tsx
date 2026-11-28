"use client";

import { useState } from "react";
import type { BridgeHealthResult } from "@/lib/chat/agent/bridge-health";

type Answer = { ok: true; message: string } | { ok: false };

type CheckState = {
  running: boolean;
  /** `null` = a consulta ao servidor falhou. */
  connection?: BridgeHealthResult | null;
  answer?: Answer;
  totalMs?: number;
};

async function checkConnection(): Promise<BridgeHealthResult | null> {
  try {
    const response = await fetch("/api/bridge/health", { cache: "no-store" });
    const data: unknown = response.ok ? await response.json() : null;
    return isBridgeHealthResult(data) ? data : null;
  } catch {
    return null;
  }
}

async function askHaiku(): Promise<Answer> {
  try {
    const response = await fetch("/api/bridge/hello", { method: "POST", cache: "no-store" });
    const data: unknown = response.ok ? await response.json() : null;
    if (data && typeof data === "object" && "message" in data && typeof data.message === "string") {
      return { ok: true, message: data.message };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

function isBridgeHealthResult(value: unknown): value is BridgeHealthResult {
  if (!value || typeof value !== "object" || !("status" in value)) return false;
  switch (value.status) {
    case "unconfigured":
      return true;
    case "ok":
      return (
        "latencyMs" in value &&
        typeof value.latencyMs === "number" &&
        (!("busy" in value) || value.busy === undefined || typeof value.busy === "boolean")
      );
    case "unauthorized":
      return "latencyMs" in value && typeof value.latencyMs === "number";
    case "unreachable":
      return (
        "latencyMs" in value &&
        typeof value.latencyMs === "number" &&
        (!("httpStatus" in value) || value.httpStatus === undefined || typeof value.httpStatus === "number")
      );
    default:
      return false;
  }
}

function formatResult(result: BridgeHealthResult): string {
  switch (result.status) {
    case "ok":
      return `Conectado via Tailscale (${result.latencyMs} ms)${result.busy ? ", ocupado no momento" : ""}`;
    case "unconfigured":
      return "Conexão Tailscale não configurada no deploy.";
    case "unauthorized":
      return "Túnel alcançou a ponte, mas o segredo falhou (401).";
    case "unreachable":
      return `Ponte Tailscale inacessível${result.httpStatus ? ` (HTTP ${result.httpStatus})` : ""}.`;
    default: {
      const _exhaustive: never = result;
      return _exhaustive;
    }
  }
}

export function BridgeCheckButton() {
  const [state, setState] = useState<CheckState>({ running: false });
  const { running, connection, answer, totalMs } = state;

  async function handleClick() {
    const began = performance.now();
    setState({ running: true });
    const connection = await checkConnection();
    setState({ running: true, connection });
    const answer = await askHaiku();
    setState({ running: false, connection, answer, totalMs: Math.round(performance.now() - began) });
  }

  return (
    <div style={{ marginTop: 16, fontSize: 14 }}>
      <button
        type="button"
        onClick={handleClick}
        disabled={running}
        style={{
          padding: "8px 14px",
          fontSize: 14,
          fontFamily: "inherit",
          cursor: running ? "wait" : "pointer",
        }}
      >
        {running ? "Testando..." : "Testar Haiku via Tailscale (temporário)"}
      </button>
      <div role="status">
        {answer && (
          <p>{answer.ok ? answer.message : "O Haiku não respondeu."}</p>
        )}
        {totalMs !== undefined && <p>Tempo total: {totalMs} ms</p>}
        {connection !== undefined && (
          <p>{connection ? formatResult(connection) : "Não foi possível consultar o servidor."}</p>
        )}
      </div>
    </div>
  );
}
