import { describe, expect, it } from "vitest";
import { createMemoryClosureStore } from "@/signals/closure-store";
import { decisionsCsv, eventsCsv } from "./csv";
import { detectEvents } from "./detector";
import { getReplay } from "./replay";
import { addManualEvent, decideEvent, runDetection } from "./service";
import { createMemoryEventStore } from "./store";
import { FALLBACK_MODEL, type TriageModel } from "./triage";

const at = Date.parse("2026-11-21T11:10:00-03:00") / 1000;

const model: TriageModel = {
  name: "modelo-teste",
  async run(prompt) {
    const events = JSON.parse(prompt) as { id: string }[];
    return {
      avaliacoes: events.map(({ id }) => ({
        id, confianca: 0.8, recomendacao: "avisar" as const, texto_sugerido: "Aviso sugerido", justificativa: "Evidência boa",
      })),
    };
  },
};

describe("detector no replay da SMTR", () => {
  it.each(["483", "557"])("acha candidatos com evidência na linha %s", (line) => {
    const events = detectEvents(getReplay(line)!, at);
    expect(events.length).toBeGreaterThan(0);
    for (const e of events) {
      expect(e.evidence).toContain("GPS SMTR");
      expect(e.confidence).toBeGreaterThan(0);
      expect(e.confidence).toBeLessThanOrEqual(1);
    }
  });

  it("ignora o que ainda não tinha chegado em `at`", () => {
    const replay = getReplay("483")!;
    const past = { ...replay, records: replay.records.filter((r) => r[1] < at && r[2] < at) };
    expect(detectEvents(replay, at)).toEqual(detectEvents(past, at));
  });
});

describe("fluxo de triagem e decisão", () => {
  it("não repete a triagem de um evento já visto", async () => {
    const deps = { store: createMemoryEventStore(), models: [model] };
    const first = await runDetection(getReplay("483")!, at, deps);
    const again = await runDetection(getReplay("483")!, at, deps);
    expect(again).toEqual(first);
    expect(await deps.store.list()).toHaveLength(first.length);
  });

  it("diz que foi regra quando o modelo falha", async () => {
    const broken: TriageModel = { name: "x", run: async () => { throw new Error("fora"); } };
    const record = await addManualEvent(
      { kind: "interdicao", line: "", description: "Via fechada", evidence: "Relato" },
      { store: createMemoryEventStore(), models: [broken] },
    );
    expect(record.triage.model).toBe(FALLBACK_MODEL);
  });

  it("publica o aviso, interdita e exporta a decisão; segunda decisão é recusada", async () => {
    const store = createMemoryEventStore();
    const closures = createMemoryClosureStore();
    const { event } = await addManualEvent(
      { kind: "interdicao", line: "", description: "Via fechada", evidence: "Relato", location: { lat: -22.91, lng: -43.19 } },
      { store, models: [model] },
    );
    expect(decisionsCsv(await store.list()).trim().split("\n")).toHaveLength(1);

    const decided = await decideEvent(
      event.id,
      { verdict: "aceitou", operator: "Ana", closure: { radiusMeters: 150, modes: ["bus"] } },
      { store, closures },
    );
    expect(decided.decision?.finalText).toBe("Aviso sugerido");
    expect(await closures.list()).toMatchObject([{ eventId: event.id, approvedBy: "Ana", reason: "Aviso sugerido" }]);
    expect(decisionsCsv(await store.list())).toContain(`${event.id},`);
    expect(eventsCsv(await store.list())).toContain(",interdicao,");
    await expect(decideEvent(event.id, { verdict: "rejeitou", operator: "Ana" }, { store, closures })).rejects.toMatchObject({ status: 409 });
  });

  it("duas decisões ao mesmo tempo criam uma interdição só", async () => {
    const store = createMemoryEventStore();
    const closures = createMemoryClosureStore();
    const { event } = await addManualEvent(
      { kind: "interdicao", line: "", description: "Via fechada", evidence: "Relato", location: { lat: -22.91, lng: -43.19 } },
      { store, models: [model] },
    );
    const input = { verdict: "aceitou" as const, operator: "Ana", closure: { radiusMeters: 150, modes: ["bus" as const] } };
    const results = await Promise.allSettled([1, 2].map(() => decideEvent(event.id, input, { store, closures })));
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await closures.list()).toHaveLength(1);
  });

  it("rejeitar um aviso não publica nada", async () => {
    const store = createMemoryEventStore();
    const { event } = await addManualEvent(
      { kind: "atraso", line: "483", description: "=cmd", evidence: "Relato" },
      { store, models: [model] },
    );
    const decided = await decideEvent(event.id, { verdict: "rejeitou", operator: "Ana" }, { store, closures: createMemoryClosureStore() });
    expect(decided.decision?.finalText).toBe("");
    expect(eventsCsv(await store.list())).toContain(",'=cmd,");
  });
});
