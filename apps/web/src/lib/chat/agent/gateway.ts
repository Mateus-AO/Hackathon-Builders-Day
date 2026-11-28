import { generateText, Output } from "ai";
import { explanationSchema, extractionSchema, toPlainText } from "../schema";
import { EXPLAIN_SYSTEM, EXTRACT_SYSTEM, explainPayload, extractPayload } from "./prompts";
import type { AgentProvider } from "./types";

/** ID do catálogo do AI Gateway (com ponto: `claude-haiku-5.5`). Troque com `AI_GATEWAY_MODEL`. */
export const GATEWAY_MODEL = "anthropic/claude-haiku-5.5";

export type GatewayOptions = {
  /** `false` quando o teto global de chamadas da hora estourou: o provedor recusa sem chamar. */
  hasBudget: () => Promise<boolean>;
  model?: string;
};

/**
 * AI Gateway da Vercel pelo AI SDK. Em produção autentica por OIDC; local, com
 * `AI_GATEWAY_API_KEY`. A saída passa pelo mesmo schema zod da ponte.
 */
export function createGatewayProvider({ hasBudget, model = GATEWAY_MODEL }: GatewayOptions): AgentProvider {
  async function guard() {
    if (!(await hasBudget())) throw new Error("Teto de chamadas ao Gateway atingido nesta hora");
  }
  return {
    name: "gateway",
    async extract(input, signal) {
      await guard();
      const { output } = await generateText({
        model,
        system: EXTRACT_SYSTEM,
        prompt: extractPayload(input),
        output: Output.object({ schema: extractionSchema }),
        abortSignal: signal,
        maxRetries: 0,
        maxOutputTokens: 300,
      });
      return extractionSchema.parse(output);
    },
    async explain(input, signal) {
      await guard();
      const { output } = await generateText({
        model,
        system: EXPLAIN_SYSTEM,
        prompt: explainPayload(input),
        output: Output.object({ schema: explanationSchema }),
        abortSignal: signal,
        maxRetries: 0,
        maxOutputTokens: 500,
      });
      return toPlainText(explanationSchema.parse(output).message);
    },
  };
}
