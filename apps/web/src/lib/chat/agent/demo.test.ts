import { describe, expect, it } from "vitest";
import { extractByRules } from "./demo";

describe("extração por regras", () => {
  it("lê destino e origem em 'como chego em X saindo da Y'", () => {
    const result = extractByRules({ text: "como chego em Ipanema saindo da Tijuca?" });
    expect(result.origin?.name).toBe("Tijuca");
    expect(result.destination?.name).toBe("Ipanema");
  });
});
