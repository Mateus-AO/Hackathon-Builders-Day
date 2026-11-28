import type { z } from "zod";
import { explanationSchema, extractionSchema, toPlainText } from "../schema";
import {
  EXPLAIN_JSON_SCHEMA,
  EXPLAIN_SYSTEM,
  EXTRACT_JSON_SCHEMA,
  EXTRACT_SYSTEM,
  explainPayload,
  extractPayload,
} from "./prompts";
import type { AgentProvider } from "./types";

/**
 * Ponte para o CLI no PC do Mateus (`tools/agent-bridge`), exposta por túnel.
 * Para remover depois da hackathon: apague este arquivo, `tools/agent-bridge/` e
 * `AGENT_BRIDGE_URL`/`AGENT_BRIDGE_SECRET`; `chain.ts` deixa de achar a ponte sozinha.
 */
export type BridgeConfig = { url: string; secret: string };

const MAX_RESPONSE_BYTES = 16_384;

export function bridgeConfig(env: Record<string, string | undefined>): BridgeConfig | undefined {
  const url = env.AGENT_BRIDGE_URL?.trim();
  const secret = env.AGENT_BRIDGE_SECRET?.trim();
  if (!url || !secret) return undefined;
  if (!/^https?:\/\//.test(url)) return undefined;
  return { url, secret };
}

async function call<T>(
  { url, secret }: BridgeConfig,
  step: "extract" | "explain",
  system: string,
  schema: unknown,
  prompt: string,
  parser: z.ZodType<T>,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ step, system, schema, prompt }),
    signal,
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Ponte respondeu ${response.status}`);
  const raw = await response.text();
  if (raw.length > MAX_RESPONSE_BYTES) throw new Error("Resposta da ponte grande demais");
  const body: unknown = JSON.parse(raw);
  const output = (body as { output?: unknown } | null)?.output;
  return parser.parse(output);
}

export function createBridgeProvider(config: BridgeConfig): AgentProvider {
  return {
    name: "bridge",
    extract(input, signal) {
      return call(config, "extract", EXTRACT_SYSTEM, EXTRACT_JSON_SCHEMA, extractPayload(input), extractionSchema, signal);
    },
    async explain(input, signal) {
      const { message } = await call(
        config,
        "explain",
        EXPLAIN_SYSTEM,
        EXPLAIN_JSON_SCHEMA,
        explainPayload(input),
        explanationSchema,
        signal,
      );
      return toPlainText(message);
    },
  };
}
