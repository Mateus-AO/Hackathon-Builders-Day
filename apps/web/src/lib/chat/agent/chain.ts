import type { AgentSource } from "@/domain/types";
import { bridgeConfig, createBridgeProvider } from "./bridge";
import { demoProvider } from "./demo";
import { createGatewayProvider } from "./gateway";
import type { AgentProvider } from "./types";

export type ChainLink = { provider: AgentProvider; timeoutMs: number };

/**
 * Provedores em ordem. Cada passo tenta do primeiro ao último; o passo 2 começa
 * de onde o passo 1 respondeu, para uma ponte que já estourou o tempo não custar
 * outros 8 s. O demo nunca falha, então a cadeia sempre responde.
 */
export class AgentChain {
  private start = 0;

  constructor(
    private readonly links: readonly ChainLink[],
    private readonly log: (line: string) => void = () => {},
  ) {}

  async run<T>(step: "extract" | "explain", call: (p: AgentProvider, signal: AbortSignal) => Promise<T>): Promise<{ value: T; source: AgentSource }> {
    for (let i = this.start; i < this.links.length; i++) {
      const { provider, timeoutMs } = this.links[i]!;
      const began = Date.now();
      try {
        const value = await call(provider, AbortSignal.timeout(timeoutMs));
        this.log(`agente ${step} ${provider.name} ok ${Date.now() - began}ms`);
        this.start = i;
        return { value, source: provider.name };
      } catch (error) {
        // Só o tipo do erro: a mensagem pode trazer o texto do passageiro.
        const kind = error instanceof Error ? error.name : "erro";
        this.log(`agente ${step} ${provider.name} falhou (${kind}) ${Date.now() - began}ms`);
      }
    }
    // Todos falharam: o próximo passo vai direto ao demo, sem repetir quem já estourou.
    this.start = this.links.length;
    const value = await call(demoProvider, AbortSignal.timeout(1000));
    return { value, source: "demo" };
  }
}

const DEFAULT_ORDER: readonly AgentSource[] = ["bridge", "gateway", "demo"];

function parseOrder(raw: string | undefined): readonly AgentSource[] {
  if (!raw?.trim()) return DEFAULT_ORDER;
  const names = raw.split(",").map((s) => s.trim());
  const valid = names.filter((n): n is AgentSource => n === "bridge" || n === "gateway" || n === "demo");
  return valid.length ? valid : DEFAULT_ORDER;
}

export type ChainEnv = Record<string, string | undefined>;

/**
 * Monta a cadeia de `AGENT_PROVIDERS` (padrão `bridge,gateway,demo`). A ponte só
 * entra com `AGENT_BRIDGE_URL` e `AGENT_BRIDGE_SECRET`; o Gateway, na Vercel ou com
 * `AI_GATEWAY_API_KEY`. Com `AGENT_PROVIDERS=bridge`, uma falha aparece como falha
 * (cai no demo, com o log dizendo por quê), sem passar pelo Gateway.
 */
export function createAgentLinks(env: ChainEnv, hasGatewayBudget: () => Promise<boolean>): ChainLink[] {
  const bridgeTimeout = Number(env.AGENT_BRIDGE_TIMEOUT_MS) || 8000;
  const links: ChainLink[] = [];
  for (const name of parseOrder(env.AGENT_PROVIDERS)) {
    if (name === "bridge") {
      const config = bridgeConfig(env);
      if (config) links.push({ provider: createBridgeProvider(config), timeoutMs: bridgeTimeout });
    } else if (name === "gateway") {
      if (env.VERCEL || env.AI_GATEWAY_API_KEY || env.VERCEL_OIDC_TOKEN) {
        const model = env.AI_GATEWAY_MODEL?.trim() || undefined;
        links.push({ provider: createGatewayProvider({ hasBudget: hasGatewayBudget, model }), timeoutMs: 8000 });
      }
    } else {
      links.push({ provider: demoProvider, timeoutMs: 1000 });
      break;
    }
  }
  return links;
}
