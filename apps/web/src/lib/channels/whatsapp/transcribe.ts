import { createGoogleGenerativeAI, type GoogleLanguageModelOptions } from "@ai-sdk/google";
import { generateText } from "ai";
import { GOOGLE_MODEL } from "@/lib/chat/agent/gateway";
import { MAX_TEXT_CHARS, toPlainText } from "@/lib/chat/schema";
import type { DownloadedMedia } from "./waha";

export type AudioTranscriber = (audio: DownloadedMedia, signal: AbortSignal) => Promise<string>;

const TRANSCRIBE_PROMPT =
  "Transcreva exatamente o que foi falado neste áudio em português do Brasil. " +
  "Devolva apenas a transcrição literal, sem aspas, sem pontuação extra de comentário e sem explicações. " +
  "Se o áudio estiver silencioso ou ininteligível, devolva uma string vazia.";

export type GeminiTranscriberOptions = {
  apiKey: string;
  modelId?: string;
  hasBudget: () => Promise<boolean>;
  fetch?: typeof globalThis.fetch;
};

/**
 * Transcreve áudio de passageiro via Gemini no Google AI Studio.
 * Não faz fallback para modelos só de texto.
 */
export function createGeminiTranscriber({
  apiKey,
  modelId = GOOGLE_MODEL,
  hasBudget,
  fetch,
}: GeminiTranscriberOptions): AudioTranscriber {
  const google = createGoogleGenerativeAI({ apiKey, fetch });
  const model = google(modelId);

  return async (audio, signal) => {
    if (!(await hasBudget())) {
      throw new Error("Teto de chamadas ao provedor em nuvem atingido nesta hora");
    }
    const { text } = await generateText({
      model,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: TRANSCRIBE_PROMPT },
            { type: "file", data: audio.bytes, mediaType: audio.mediaType },
          ],
        },
      ],
      providerOptions: {
        google: {
          thinkingConfig: { thinkingLevel: "low" },
        } satisfies GoogleLanguageModelOptions,
      },
      abortSignal: signal,
      maxRetries: 0,
      maxOutputTokens: 256,
    });
    const transcript = toPlainText(text).trim().slice(0, MAX_TEXT_CHARS).trim();
    if (!transcript) {
      throw new Error("Transcrição vazia");
    }
    return transcript;
  };
}

/** Cria o transcritor Gemini a partir do ambiente; `undefined` sem `GOOGLE_GENERATIVE_AI_API_KEY`. */
export function createGeminiTranscriberFromEnv(
  env: Record<string, string | undefined>,
  hasBudget: () => Promise<boolean>,
  fetch?: typeof globalThis.fetch,
): AudioTranscriber | undefined {
  const apiKey = env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  if (!apiKey) return undefined;
  const modelId = env.GOOGLE_MODEL?.trim() || GOOGLE_MODEL;
  return createGeminiTranscriber({ apiKey, modelId, hasBudget, fetch });
}
