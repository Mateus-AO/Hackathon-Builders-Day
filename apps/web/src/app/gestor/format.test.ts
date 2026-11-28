import { describe, expect, it } from "vitest";
import type { EventRecord } from "@/domain/types";
import {
  buildClosureBody,
  buildDecisionBody,
  buildManualEventBody,
  cleanStopName,
  csvCellLabel,
  eventLabel,
  evidenceToRio,
  formatRioClock,
  initialDecisionDraft,
  localInputToRioIso,
  nearestPlace,
  parseClosureReason,
  previewFinalText,
  replaySteps,
  sortQueue,
  toRioIso,
  triageBadge,
  triageSource,
  verdictOptions,
  type DecisionDraft,
} from "./format";

function record(overrides: { recommendation?: "avisar" | "nao_avisar"; location?: boolean; suggestedText?: string } = {}): EventRecord {
  const recommendation = overrides.recommendation ?? "avisar";
  return {
    event: {
      id: "EVT-1",
      detectedAt: "2026-11-21T14:08:00Z",
      kind: "comboio",
      line: "483",
      description: "Dois ônibus da 483 juntos",
      evidence: "GPS SMTR: A às 14:05:12Z e B às 14:06:40Z",
      confidence: 0.8,
      detector: "regras-gps-v1",
      ...(overrides.location !== false && { location: { lat: -22.91, lng: -43.18 } }),
    },
    triage: {
      evaluatedAt: "2026-11-28T18:00:00Z",
      model: "claude-haiku-5-5",
      confidence: 0.7,
      recommendation,
      suggestedText: overrides.suggestedText ?? (recommendation === "avisar" ? "Linha 483 com intervalo irregular" : ""),
      justification: "porque sim",
    },
  };
}

const draft = (r: EventRecord, patch: Partial<DecisionDraft> = {}): DecisionDraft => ({ ...initialDecisionDraft(r), ...patch });

describe("horário do Rio", () => {
  it("converte UTC para BRT", () => {
    expect(formatRioClock("2026-11-21T14:08:00Z")).toBe("11:08");
  });

  it("monta ISO com fuso -03:00", () => {
    expect(toRioIso(Date.parse("2026-11-21T14:10:00Z"))).toBe("2026-11-21T11:10:00-03:00");
    expect(localInputToRioIso("2026-11-28T19:30")).toBe("2026-11-28T19:30:00-03:00");
    expect(localInputToRioIso("")).toBeUndefined();
  });

  it("gera os instantes da janela do replay com as pontas", () => {
    const steps = replaySteps("2026-11-21T10:20:00-03:00", "2026-11-21T11:30:00-03:00");
    expect(steps[0]).toBe("2026-11-21T10:20:00-03:00");
    expect(steps.at(-1)).toBe("2026-11-21T11:30:00-03:00");
    expect(steps).toContain("2026-11-21T11:10:00-03:00");
    expect(steps).toHaveLength(15);
  });

  it("troca os relógios UTC da evidência pelo horário do Rio", () => {
    expect(evidenceToRio("GPS SMTR: A às 14:05:12Z e B às 02:06:40Z")).toBe("GPS SMTR: A às 11:05:12 e B às 23:06:40");
  });
});

describe("selo da triagem", () => {
  it("nunca chama a regra de IA", () => {
    expect(triageSource("regra-triagem-v1")).toEqual({ label: "Regra (fallback)", isAi: false });
    expect(triageSource("gemini-4-neon")).toEqual({ label: "Triagem IA", isAi: true });
  });
});

describe("previewFinalText segue a tabela do README", () => {
  const base = { suggestedText: "sugerido", description: "descrição", text: "meu texto" };
  it.each([
    ["aceitou", "avisar", "sugerido"],
    ["aceitou", "nao_avisar", ""],
    ["ajustou", "avisar", "meu texto"],
    ["ajustou", "nao_avisar", "meu texto"],
    ["rejeitou", "avisar", ""],
    ["rejeitou", "nao_avisar", "meu texto"],
  ] as const)("%s + IA %s → %j", (verdict, recommendation, expected) => {
    expect(previewFinalText({ ...base, verdict, recommendation })).toBe(expected);
  });

  it("aceitar sem texto sugerido publica a descrição; rejeitar nao_avisar sem texto também", () => {
    expect(previewFinalText({ ...base, suggestedText: "", verdict: "aceitou", recommendation: "avisar" })).toBe("descrição");
    expect(previewFinalText({ ...base, text: " ", verdict: "rejeitou", recommendation: "nao_avisar" })).toBe("descrição");
  });
});

describe("buildDecisionBody", () => {
  it("nenhuma decisão nasce marcada e registrar sem escolher volta erro", () => {
    const r = record();
    expect(initialDecisionDraft(r).verdict).toBeNull();
    expect(buildDecisionBody(r, initialDecisionDraft(r), "Ana")).toEqual({ ok: false, error: "Escolha uma decisão" });
  });

  it("aceitar manda só verdict e operator", () => {
    const r = record();
    expect(buildDecisionBody(r, draft(r, { verdict: "aceitou", text: "ignorado" }), " Ana ")).toEqual({
      ok: true,
      body: { verdict: "aceitou", operator: "Ana" },
    });
  });

  it("ajustar exige texto", () => {
    const r = record();
    expect(buildDecisionBody(r, draft(r, { verdict: "ajustou", text: "  " }), "Ana").ok).toBe(false);
    expect(buildDecisionBody(r, draft(r, { verdict: "ajustou", text: "Novo aviso" }), "Ana")).toEqual({
      ok: true,
      body: { verdict: "ajustou", operator: "Ana", text: "Novo aviso" },
    });
  });

  it("exige operador", () => {
    const r = record();
    expect(buildDecisionBody(r, draft(r), "  ")).toEqual({ ok: false, error: "Informe o nome do operador." });
  });

  it("interdição com local do evento manda raio, modos e fim", () => {
    const r = record();
    const d = draft(r, { verdict: "aceitou", withClosure: true });
    d.closure = { ...d.closure, modes: ["bus", "vlt"], endsAt: "2026-11-28T19:00" };
    expect(buildDecisionBody(r, d, "Ana")).toEqual({
      ok: true,
      body: {
        verdict: "aceitou",
        operator: "Ana",
        closure: { radiusMeters: 200, modes: ["bus", "vlt"], location: { lat: -22.91, lng: -43.18 }, endsAt: "2026-11-28T19:00:00-03:00" },
      },
    });
  });

  it("recusa interdição quando a decisão não publica aviso", () => {
    const r = record();
    const result = buildDecisionBody(r, draft(r, { verdict: "rejeitou", withClosure: true }), "Ana");
    expect(result.ok).toBe(false);
  });

  it("recusa interdição sem local e raio acima de 5000", () => {
    const noLoc = record({ location: false });
    expect(buildDecisionBody(noLoc, draft(noLoc, { verdict: "aceitou", withClosure: true }), "Ana").ok).toBe(false);
    const r = record();
    const d = draft(r, { verdict: "aceitou", withClosure: true });
    d.closure = { ...d.closure, radiusMeters: "6000" };
    expect(buildDecisionBody(r, d, "Ana").ok).toBe(false);
  });

  it("rejeitar uma recomendação nao_avisar pode publicar texto próprio", () => {
    const r = record({ recommendation: "nao_avisar" });
    expect(buildDecisionBody(r, draft(r, { verdict: "rejeitou", text: "Avisar mesmo assim" }), "Ana")).toEqual({
      ok: true,
      body: { verdict: "rejeitou", operator: "Ana", text: "Avisar mesmo assim" },
    });
  });
});

describe("sortQueue", () => {
  const rec = (id: string, recommendation: "avisar" | "nao_avisar", confidence: number, decidedAt?: string): EventRecord => {
    const r = record({ recommendation });
    return {
      ...r,
      event: { ...r.event, id, confidence },
      ...(decidedAt && { decision: { verdict: "aceitou" as const, operator: "Ana", decidedAt, finalText: "" } }),
    };
  };

  it("pendentes primeiro; IA avisar antes de não avisar; depois maior confiança", () => {
    const queue = [
      rec("decidido-velho", "avisar", 0.99, "2026-11-28T10:00:00Z"),
      rec("nao-avisar-93", "nao_avisar", 0.93),
      rec("avisar-67", "avisar", 0.67),
      rec("avisar-80", "avisar", 0.8),
      rec("decidido-novo", "nao_avisar", 0.5, "2026-11-28T12:00:00Z"),
      rec("nao-avisar-69", "nao_avisar", 0.69),
    ];
    expect(sortQueue(queue).map((r) => r.event.id)).toEqual([
      "avisar-80", "avisar-67", "nao-avisar-93", "nao-avisar-69", "decidido-novo", "decidido-velho",
    ]);
  });

  it("não altera a lista recebida", () => {
    const queue = [rec("b", "nao_avisar", 0.9), rec("a", "avisar", 0.1)];
    sortQueue(queue);
    expect(queue.map((r) => r.event.id)).toEqual(["b", "a"]);
  });
});

describe("nearestPlace", () => {
  const places = [
    { name: "Copacabana", location: { lat: -22.9667, lng: -43.1867 } },
    { name: "Lapa", location: { lat: -22.9139, lng: -43.185 } },
  ];

  it("acha o lugar mais próximo dentro do limite", () => {
    expect(nearestPlace(places, { lat: -22.9711, lng: -43.1822 }, 1500)?.place.name).toBe("Copacabana");
  });

  it("não inventa lugar quando nada está perto", () => {
    expect(nearestPlace(places, { lat: -22.9711, lng: -43.1822 }, 100)).toBeUndefined();
  });
});

describe("buildManualEventBody", () => {
  const empty = { kind: "interdicao" as const, line: "", description: "", evidence: "", vehicleId: "", stopId: "", lat: "", lng: "" };

  it("omite opcionais vazios", () => {
    expect(buildManualEventBody({ ...empty, line: "483", description: " Rua fechada " })).toEqual({
      ok: true,
      body: { kind: "interdicao", line: "483", description: "Rua fechada" },
    });
  });

  it("exige descrição e lat/lng completos", () => {
    expect(buildManualEventBody(empty).ok).toBe(false);
    expect(buildManualEventBody({ ...empty, description: "x", lat: "-22.9" }).ok).toBe(false);
    expect(buildManualEventBody({ ...empty, description: "x", lat: "-22.9", lng: "-43.1" })).toMatchObject({
      ok: true,
      body: { location: { lat: -22.9, lng: -43.1 } },
    });
  });
});

describe("buildClosureBody", () => {
  const base = { kind: "operator" as const, reason: "Obra", modes: ["bus" as const], radiusMeters: "150", lat: "-22.9139", lng: "-43.185", endsAt: "" };

  it("monta NewClosure com zona e aprovador", () => {
    expect(buildClosureBody(base, "Ana")).toEqual({
      ok: true,
      body: { kind: "operator", reason: "Obra", modes: ["bus"], zone: { center: { lat: -22.9139, lng: -43.185 }, radiusMeters: 150 }, approvedBy: "Ana" },
    });
  });

  it("exige motivo, modo e local", () => {
    expect(buildClosureBody({ ...base, reason: "" }, "Ana").ok).toBe(false);
    expect(buildClosureBody({ ...base, modes: [] }, "Ana").ok).toBe(false);
    expect(buildClosureBody({ ...base, lat: "", lng: "" }, "Ana").ok).toBe(false);
  });
});

describe("verdictOptions diz o efeito de cada decisão antes do clique", () => {
  it("com IA avisar: publicar o sugerido, avisar com outro texto, não avisar", () => {
    const options = verdictOptions("avisar");
    expect(options.map((o) => [o.verdict, o.label])).toEqual([
      ["aceitou", "Publicar o aviso sugerido"],
      ["ajustou", "Avisar com outro texto"],
      ["rejeitou", "Não avisar"],
    ]);
    expect(options.every((o) => o.effect.length > 0)).toBe(true);
  });

  it("com IA não avisar: não avisar, avisar com outro texto, avisar mesmo assim", () => {
    expect(verdictOptions("nao_avisar").map((o) => [o.verdict, o.label])).toEqual([
      ["aceitou", "Não avisar o passageiro"],
      ["ajustou", "Avisar com outro texto"],
      ["rejeitou", "Avisar mesmo assim"],
    ]);
  });

  it.each(["avisar", "nao_avisar"] as const)("com IA %s, publishes bate com o que a decisão realmente publica", (recommendation) => {
    for (const option of verdictOptions(recommendation)) {
      const published = previewFinalText({ verdict: option.verdict, recommendation, suggestedText: "sugerido", description: "descrição", text: "meu texto" });
      expect(option.publishes, `${recommendation}/${option.verdict}`).toBe(published !== "");
    }
  });

  it("o campo de texto é obrigatório só ao ajustar e opcional só ao avisar contra a IA", () => {
    expect(verdictOptions("avisar").map((o) => o.text)).toEqual(["none", "required", "none"]);
    expect(verdictOptions("nao_avisar").map((o) => o.text)).toEqual(["none", "required", "optional"]);
  });

  it("decisão que não publica recusa interdição no corpo", () => {
    const r = record({ recommendation: "nao_avisar" });
    expect(buildDecisionBody(r, draft(r, { verdict: "aceitou", withClosure: true }), "ana").ok).toBe(false);
    expect(buildDecisionBody(r, draft(r, { verdict: "rejeitou", withClosure: true }), "ana").ok).toBe(true);
  });
});

describe("triageBadge", () => {
  const base = { model: "claude-haiku-5-5", recommendation: "nao_avisar", confidence: 0.2 } as const;
  it("mostra a confiança da IA, não a do detector", () => {
    expect(triageBadge(base)).toBe("IA: não avisar · 20%");
  });
  it("a regra de fallback nunca vira IA", () => {
    expect(triageBadge({ ...base, model: "regra-triagem-v1", recommendation: "avisar", confidence: 0.6 })).toBe("Regra: avisar · 60%");
  });
});

describe("csvCellLabel traduz a prévia sem mexer no arquivo", () => {
  it("traduz recomendação, decisão, tipo, confiança e detector manual", () => {
    expect(csvCellLabel("recomendacao", "nao_avisar")).toBe("Não avisar");
    expect(csvCellLabel("recomendacao", "avisar")).toBe("Avisar");
    expect(csvCellLabel("decisao_humana", "aceitou")).toBe("Aceitou");
    expect(csvCellLabel("tipo", "viagem_nao_saiu")).toBe("Viagem não saiu");
    expect(csvCellLabel("confianca", "0.93")).toBe("93%");
    expect(csvCellLabel("modelo_detector", "manual")).toBe("Manual");
  });
  it("deixa texto livre e valores desconhecidos como vieram", () => {
    expect(csvCellLabel("texto_final", "Aviso: rua fechada")).toBe("Aviso: rua fechada");
    expect(csvCellLabel("texto_final", "")).toBe("Nada publicado");
    expect(csvCellLabel("tipo", "outro")).toBe("outro");
    expect(csvCellLabel("confianca", "")).toBe("");
  });
});

describe("cleanStopName tira o jargão do GTFS", () => {
  it("tira o prefixo do corredor BRS e os rótulos de ponto", () => {
    expect(cleanStopName("BRS 1,2,3,I: Duvivier")).toBe("Duvivier");
    expect(cleanStopName("BRS 3,I: Apollo Onze")).toBe("Apollo Onze");
    expect(cleanStopName("Ponto Regulador: Rio das Pedras :: Jardim Clarice")).toBe("Rio das Pedras");
  });
  it("tira o complemento depois de :: e mantém o resto do nome", () => {
    expect(cleanStopName("Estação Penha :: Norte")).toBe("Estação Penha");
    expect(cleanStopName("Almirante Mariath (Portão 24) :: Linhas Municipais")).toBe("Almirante Mariath (Portão 24)");
    expect(cleanStopName("Fiocruz")).toBe("Fiocruz");
  });
  it("limpa o nome do ponto dentro de uma frase", () => {
    expect(cleanStopName("14 min sem ônibus da linha 483 no ponto BRS 1,2,3,I: Duvivier, sentido General Osório. A mediana é 5 min."))
      .toBe("14 min sem ônibus da linha 483 no ponto Duvivier, sentido General Osório. A mediana é 5 min.");
  });
});

describe("parseClosureReason separa o selo do replay do texto", () => {
  it("transforma o prefixo [Replay AAAA-MM-DD] numa data legível e devolve só o texto", () => {
    expect(parseClosureReason("[Replay 2026-11-21] Linha 483 com maior espera")).toEqual({ replayDate: "sáb., 21/11/2026", text: "Linha 483 com maior espera" });
  });
  it("deixa o motivo de uma interdição manual como veio", () => {
    expect(parseClosureReason("Show na Praia de Copacabana")).toEqual({ text: "Show na Praia de Copacabana" });
  });
  it("só reconhece o prefixo no começo do texto", () => {
    expect(parseClosureReason("Obra [Replay 2026-11-21] na rua")).toEqual({ text: "Obra [Replay 2026-11-21] na rua" });
  });
});

describe("eventLabel e a prévia do CSV sem ids", () => {
  it("descreve o evento por tipo e linha, sem o parêntese do tipo", () => {
    expect(eventLabel({ kind: "buraco", line: "483" })).toBe("Buraco na operação · Linha 483");
    expect(eventLabel({ kind: "interdicao" })).toBe("Interdição");
  });
  it("mostra o instante do evento com o tipo de relógio", () => {
    expect(csvCellLabel("detectado_em", "2026-11-21T14:10:00Z", { modelo_detector: "regras-gps-v1" })).toBe("sáb., 21/11, 11:10 · simulado");
    expect(csvCellLabel("detectado_em", "2026-11-28T20:57:00Z", { modelo_detector: "manual" })).toBe("sáb., 28/11, 17:57 · hora real");
  });
  it("limpa o nome do ponto no aviso publicado", () => {
    expect(csvCellLabel("texto_final", "Linha 483 no ponto BRS 1,3,I: Bolívar")).toBe("Linha 483 no ponto Bolívar");
  });
});
