"use client";

import { useState } from "react";
import type { BridgeHealthResult } from "@/lib/chat/agent/bridge-health";

type CheckState =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "done"; result: BridgeHealthResult }
  | { phase: "error" };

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
  const [state, setState] = useState<CheckState>({ phase: "idle" });

  async function handleClick() {
    setState({ phase: "checking" });
    try {
      const response = await fetch("/api/bridge/health", { cache: "no-store" });
      if (!response.ok) {
        setState({ phase: "error" });
        return;
      }
      const data: unknown = await response.json();
      if (!isBridgeHealthResult(data)) {
        setState({ phase: "error" });
        return;
      }
      setState({ phase: "done", result: data });
    } catch {
      setState({ phase: "error" });
    }
  }

  const checking = state.phase === "checking";

  return (
    <div style={{ marginTop: 16, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
      <button
        type="button"
        onClick={handleClick}
        disabled={checking}
        style={{
          padding: "8px 14px",
          fontSize: 14,
          fontFamily: "inherit",
          cursor: checking ? "wait" : "pointer",
        }}
      >
        {checking ? "Testando..." : "Testar conexão Tailscale (temporário)"}
      </button>
      {state.phase === "done" && (
        <span role="status" style={{ fontSize: 14 }}>
          {formatResult(state.result)}
        </span>
      )}
      {state.phase === "error" && (
        <span role="status" style={{ fontSize: 14 }}>
          Não foi possível consultar o servidor.
        </span>
      )}
    </div>
  );
}
