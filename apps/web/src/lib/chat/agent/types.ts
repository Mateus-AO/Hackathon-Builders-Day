import type { AgentSource, Place, RankedRoute, RouteRequest } from "@/domain/types";
import type { AvoidedClosure } from "@/lib/routing";
import type { Extraction } from "../schema";

export type ExtractInput = {
  text: string;
  /** O que a conversa estava esperando, se a mensagem anterior perguntou algo. */
  awaiting?: "origin" | "destination";
};

export type ExplainInput = {
  request: RouteRequest & { origin: Place; destination: Place };
  routes: readonly RankedRoute[];
  avoidedClosures: readonly AvoidedClosure[];
  signalSource: "stub" | "remote";
};

/** Um provedor de agente. Rejeita se não conseguir; a cadeia tenta o próximo. */
export type AgentProvider = {
  readonly name: AgentSource;
  extract(input: ExtractInput, signal: AbortSignal): Promise<Extraction>;
  /** Texto puro em português. */
  explain(input: ExplainInput, signal: AbortSignal): Promise<string>;
};
