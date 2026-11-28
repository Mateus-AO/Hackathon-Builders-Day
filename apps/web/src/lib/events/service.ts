import { z } from "zod";
import type { EventDecision, EventRecord, SegmentMode, TransitEvent } from "@/domain/types";
import type { ClosureStore } from "@/signals/closure-store";
import { detectEvents, type Replay } from "./detector";
import type { EventStore } from "./store";
import { triageEvents, type TriageModel } from "./triage";

/** Cabe numa chamada de triagem dentro do tempo da função. */
const MAX_PER_DETECTION = 6;

export type EventDeps = { store: EventStore; models: readonly TriageModel[]; log?: (line: string) => void };

async function triageAndSave(events: TransitEvent[], { store, models, log }: EventDeps): Promise<EventRecord[]> {
  const triages = await triageEvents(events, models, { log });
  return Promise.all(events.map((event, i) => store.create({ event, triage: triages[i]! })));
}

/** Roda o detector no replay e tria só o que ainda não está no store. */
export async function runDetection(replay: Replay, at: number, deps: EventDeps): Promise<EventRecord[]> {
  const found = detectEvents(replay, at).slice(0, MAX_PER_DETECTION);
  const existing = new Map((await deps.store.list()).map((r) => [r.event.id, r]));
  const fresh = await triageAndSave(found.filter((e) => !existing.has(e.id)), deps);
  const byId = new Map(fresh.map((r) => [r.event.id, r]));
  return found.map((e) => existing.get(e.id) ?? byId.get(e.id)!);
}

const location = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const text = (max: number) => z.string().trim().min(1).max(max);

export const manualEventSchema = z.object({
  kind: z.enum(["atraso", "viagem_nao_saiu", "desvio", "comboio", "buraco", "interdicao"]),
  line: z.string().trim().max(20).default(""),
  description: text(300),
  evidence: text(300).default("Relato do operador"),
  vehicleId: text(20).optional(),
  stopId: text(40).optional(),
  location: location.optional(),
});

/** Evento informado pelo operador; passa pela mesma triagem. */
export async function addManualEvent(input: z.infer<typeof manualEventSchema>, deps: EventDeps, now = new Date()): Promise<EventRecord> {
  const event: TransitEvent = {
    ...input,
    id: `ev-manual-${crypto.randomUUID().slice(0, 8)}`,
    detectedAt: now.toISOString(),
    confidence: 1,
    detector: "manual",
  };
  return (await triageAndSave([event], deps))[0]!;
}

export const decisionSchema = z.object({
  verdict: z.enum(["aceitou", "ajustou", "rejeitou"]),
  operator: text(60),
  /** Obrigatório em `ajustou`; em `rejeitou` de um `nao_avisar`, publica este texto. */
  text: text(240).optional(),
  /** Interdita as vias em volta do evento. */
  closure: z
    .object({
      radiusMeters: z.number().positive().max(5000),
      modes: z.array(z.enum(["bus", "metro", "vlt", "walk"])).min(1),
      location: location.optional(),
      endsAt: z.iso.datetime({ offset: true }).optional(),
    })
    .optional(),
});

export class DecisionError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409) {
    super(message);
  }
}

async function decide(
  id: string,
  input: z.infer<typeof decisionSchema>,
  { store, closures, now = new Date() }: { store: EventStore; closures: ClosureStore; now?: Date },
): Promise<EventRecord> {
  const record = await store.get(id);
  if (!record) throw new DecisionError("Evento não encontrado", 404);
  if (record.decision) throw new DecisionError("Evento já decidido", 409);
  const { event, triage } = record;
  const { verdict, operator } = input;
  const warned = triage.recommendation === "avisar";

  let finalText = "";
  if (verdict === "ajustou") {
    if (!input.text) throw new DecisionError("`ajustou` precisa de `text`", 400);
    finalText = input.text;
  } else if (verdict === "aceitou") {
    finalText = warned ? triage.suggestedText || event.description : "";
  } else if (!warned) {
    finalText = input.text ?? event.description;
  }

  const decision: EventDecision = { verdict, operator, decidedAt: now.toISOString(), finalText };
  if (input.closure) {
    const center = input.closure.location ?? event.location;
    if (!finalText) throw new DecisionError("Só dá para interditar quando o aviso é publicado", 400);
    if (!center) throw new DecisionError("Evento sem local: informe `closure.location`", 400);
    const modes: SegmentMode[] = [...new Set(input.closure.modes)];
    const closure = await closures.add({
      kind: "operator",
      // A interdição vale no roteamento ao vivo: o passageiro precisa saber que veio de replay.
      reason: `${event.detector === "manual" ? "" : `[Replay ${event.detectedAt.slice(0, 10)}] `}${finalText}`.slice(0, 200),
      modes,
      zone: { center, radiusMeters: input.closure.radiusMeters },
      ...(input.closure.endsAt && { endsAt: input.closure.endsAt }),
      eventId: event.id,
      approvedBy: operator,
    });
    decision.closureId = closure.id;
  }
  const decided = { ...record, decision };
  await store.put(decided);
  return decided;
}

/** Uma decisão por evento, mesmo com dois pedidos ao mesmo tempo. */
export async function decideEvent(...args: Parameters<typeof decide>): Promise<EventRecord> {
  const [id, , { store }] = args;
  if (!(await store.claim(id))) throw new DecisionError("Evento já decidido ou em decisão", 409);
  try {
    return await decide(...args);
  } catch (error) {
    await store.release(id);
    throw error;
  }
}
