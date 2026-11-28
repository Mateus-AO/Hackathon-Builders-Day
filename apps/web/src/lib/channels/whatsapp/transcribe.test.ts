import { describe, expect, it } from "vitest";
import { GOOGLE_MODEL } from "@/lib/chat/agent/gateway";
import { MAX_TEXT_CHARS } from "@/lib/chat/schema";
import { createGeminiTranscriber, createGeminiTranscriberFromEnv } from "./transcribe";

function geminiOkResponse(text: string): Response {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [{ text }],
            role: "model",
          },
          finishReason: "STOP",
        },
      ],
      usageMetadata: {
        promptTokenCount: 10,
        candidatesTokenCount: 5,
        totalTokenCount: 15,
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

const sampleAudio = { bytes: new Uint8Array([0x4f, 0x67, 0x67, 0x53]), mediaType: "audio/ogg" };

describe("createGeminiTranscriberFromEnv", () => {
  it("returns undefined when GOOGLE_GENERATIVE_AI_API_KEY is missing or blank (never falls back to Claude)", () => {
    expect(createGeminiTranscriberFromEnv({}, async () => true)).toBeUndefined();
    expect(createGeminiTranscriberFromEnv({ GOOGLE_GENERATIVE_AI_API_KEY: "   " }, async () => true)).toBeUndefined();
    expect(
      createGeminiTranscriberFromEnv({ VERCEL: "1", AI_GATEWAY_API_KEY: "gateway-key" }, async () => true),
    ).toBeUndefined();
  });

  it("uses GOOGLE_MODEL by default and sends the audio file with low thinking level", async () => {
    const calls: { url: string; headers: Record<string, string>; body: unknown }[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      calls.push({
        url: String(input),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: JSON.parse(String(init?.body)),
      });
      return geminiOkResponse("  *de Copacabana* para o Maracanã  ");
    };

    const transcribe = createGeminiTranscriberFromEnv({ GOOGLE_GENERATIVE_AI_API_KEY: "test-key" }, async () => true, fetch);
    expect(transcribe).toBeDefined();

    const transcript = await transcribe!(sampleAudio, AbortSignal.timeout(5000));
    expect(transcript).toBe("de Copacabana para o Maracanã");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain(`/models/${GOOGLE_MODEL}:generateContent`);
    expect(calls[0]!.headers["x-goog-api-key"]).toBe("test-key");

    const serialized = JSON.stringify(calls[0]!.body);
    expect(serialized).toContain("audio/ogg");
    expect(serialized).toContain(Buffer.from(sampleAudio.bytes).toString("base64"));
    expect(serialized).toContain('"thinkingLevel":"low"');
  });

  it("respects GOOGLE_MODEL override from environment", async () => {
    const urls: string[] = [];
    const fetch: typeof globalThis.fetch = async (input) => {
      urls.push(String(input));
      return geminiOkResponse("da Tijuca pra Lapa");
    };

    const transcribe = createGeminiTranscriberFromEnv(
      { GOOGLE_GENERATIVE_AI_API_KEY: "test-key", GOOGLE_MODEL: "gemini-2.5-flash" },
      async () => true,
      fetch,
    );
    const transcript = await transcribe!(sampleAudio, AbortSignal.timeout(5000));
    expect(transcript).toBe("da Tijuca pra Lapa");
    expect(urls[0]).toContain("/models/gemini-2.5-flash:generateContent");
  });

  it("rejects before calling Gemini when the hourly budget is exhausted", async () => {
    let fetchCalls = 0;
    const fetch: typeof globalThis.fetch = async () => {
      fetchCalls += 1;
      return geminiOkResponse("nunca deveria chegar aqui");
    };

    const transcribe = createGeminiTranscriber({
      apiKey: "test-key",
      hasBudget: async () => false,
      fetch,
    });

    await expect(transcribe(sampleAudio, AbortSignal.timeout(5000))).rejects.toThrow(/Teto/);
    expect(fetchCalls).toBe(0);
  });

  it("throws when Gemini returns an empty or unintelligible transcription and caps long output at MAX_TEXT_CHARS", async () => {
    const emptyFetch: typeof globalThis.fetch = async () => geminiOkResponse("   ***   ");
    const emptyTranscriber = createGeminiTranscriber({
      apiKey: "test-key",
      hasBudget: async () => true,
      fetch: emptyFetch,
    });
    await expect(emptyTranscriber(sampleAudio, AbortSignal.timeout(5000))).rejects.toThrow(/vazia/i);

    const longFetch: typeof globalThis.fetch = async () => geminiOkResponse("a".repeat(800));
    const longTranscriber = createGeminiTranscriber({
      apiKey: "test-key",
      hasBudget: async () => true,
      fetch: longFetch,
    });
    const transcript = await longTranscriber(sampleAudio, AbortSignal.timeout(5000));
    expect(transcript).toHaveLength(MAX_TEXT_CHARS);
  });
});
