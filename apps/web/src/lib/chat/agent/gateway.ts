import { createGoogleGenerativeAI, type GoogleLanguageModelOptions } from "@ai-sdk/google";
import { generateText, Output } from "ai";
import { explanationSchema, extractionSchema, toPlainText } from "../schema";
import { EXPLAIN_SYSTEM, EXTRACT_SYSTEM, explainPayload, extractPayload } from "./prompts";
import type { AgentProvider } from "./types";

/** Modelo padrão na API direta do Google AI Studio. Troque com `GOOGLE_MODEL`. */
export const GOOGLE_MODEL = "gemini-4-neon";

/** ID do catálogo do AI Gateway (com ponto: `claude-haiku-5.5`). Troque com `AI_GATEWAY_MODEL`. */
export const GATEWAY_MODEL = "anthropic/claude-haiku-5.5";

type GenerateTextArgs = Parameters<typeof generateText>[0];

export type CloudModel = {
  id: string;
  model: GenerateTextArgs["model"];
  providerOptions?: GenerateTextArgs["providerOptions"];
};

/**
 * Escolhe o modelo em nuvem a partir do ambiente: `GOOGLE_GENERATIVE_AI_API_KEY`
 * tem prioridade (usa Gemini 4 Neon com thinking `low` direto no Google AI Studio);
 * sem ela, cai no AI Gateway da Vercel quando disponível.
 */
export function resolveCloudModel(env: Record<string, string | undefined>): CloudModel | undefined {
  const googleKey = env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  if (googleKey) {
    const id = env.GOOGLE_MODEL?.trim() || GOOGLE_MODEL;
    const google = createGoogleGenerativeAI({ apiKey: googleKey });
    return {
      id,
      model: google(id),
      providerOptions: {
        google: {
          thinkingConfig: { thinkingLevel: "low" },
        } satisfies GoogleLanguageModelOptions,
      },
    };
  }
  if (env.VERCEL || env.AI_GATEWAY_API_KEY || env.VERCEL_OIDC_TOKEN) {
    const id = env.AI_GATEWAY_MODEL?.trim() || GATEWAY_MODEL;
    return { id, model: id };
  }
  return undefined;
}

export type GatewayOptions = {
  /** `false` quando o teto global de chamadas da hora estourou: o provedor recusa sem chamar. */
  hasBudget: () => Promise<boolean>;
  cloud: CloudModel;
};

/**
 * Fallback em nuvem pelo AI SDK (Google AI Studio ou AI Gateway da Vercel).
 * A saída passa pelo mesmo schema zod da ponte.
 */
export function createGatewayProvider({ hasBudget, cloud }: GatewayOptions): AgentProvider {
  async function guard() {
    if (!(await hasBudget())) throw new Error("Teto de chamadas ao provedor em nuvem atingido nesta hora");
  }
  return {
    name: "gateway",
    async extract(input, signal) {
      await guard();
      const { output } = await generateText({
        model: cloud.model,
        providerOptions: cloud.providerOptions,
        system: EXTRACT_SYSTEM,
        prompt: extractPayload(input),
        output: Output.object({ schema: extractionSchema }),
        abortSignal: signal,
        maxRetries: 0,
        maxOutputTokens: 1024,
      });
      return extractionSchema.parse(output);
    },
    async explain(input, signal) {
      await guard();
      const { output } = await generateText({
        model: cloud.model,
        providerOptions: cloud.providerOptions,
        system: EXPLAIN_SYSTEM,
        prompt: explainPayload(input),
        output: Output.object({ schema: explanationSchema }),
        abortSignal: signal,
        maxRetries: 0,
        maxOutputTokens: 1024,
      });
      return toPlainText(explanationSchema.parse(output).message);
    },
  };
}
