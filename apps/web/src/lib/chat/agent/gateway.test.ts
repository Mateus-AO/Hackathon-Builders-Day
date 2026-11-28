import { describe, expect, it } from "vitest";
import { createTriageModels } from "@/lib/events/triage";
import { createAgentLinks } from "./chain";
import { GATEWAY_MODEL, GOOGLE_MODEL, resolveCloudModel } from "./gateway";

describe("resolveCloudModel", () => {
  it("prefere Google AI Studio com gemini-4-neon e thinking low mesmo na Vercel", () => {
    const cloud = resolveCloudModel({
      VERCEL: "1",
      GOOGLE_GENERATIVE_AI_API_KEY: "test-key",
    });
    expect(cloud?.id).toBe(GOOGLE_MODEL);
    expect(cloud?.model).toBeTypeOf("object");
    expect(cloud?.providerOptions).toEqual({
      google: { thinkingConfig: { thinkingLevel: "low" } },
    });
  });

  it("aceita override do modelo do Google via GOOGLE_MODEL", () => {
    const cloud = resolveCloudModel({
      GOOGLE_GENERATIVE_AI_API_KEY: "test-key",
      GOOGLE_MODEL: "gemini-2.5-flash",
    });
    expect(cloud?.id).toBe("gemini-2.5-flash");
  });

  it("cai no AI Gateway da Vercel quando não há chave do Google", () => {
    const cloud = resolveCloudModel({ VERCEL: "1" });
    expect(cloud).toEqual({ id: GATEWAY_MODEL, model: GATEWAY_MODEL });
  });

  it("retorna undefined sem credenciais em nuvem", () => {
    expect(resolveCloudModel({})).toBeUndefined();
  });

  it("liga o provedor do Google na cadeia do chat e na triagem", () => {
    const env = { GOOGLE_GENERATIVE_AI_API_KEY: "test-key" };
    const links = createAgentLinks(env, async () => true);
    expect(links.map((l) => l.provider.name)).toEqual(["gateway", "demo"]);

    const triage = createTriageModels(env);
    expect(triage.map((m) => m.name)).toEqual([GOOGLE_MODEL]);
  });
});
