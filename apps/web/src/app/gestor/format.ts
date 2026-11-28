import type {
  ClosureKind,
  EventKind,
  EventRecord,
  HumanVerdict,
  LatLng,
  NewClosure,
  SegmentMode,
  TransitEvent,
  TriageRecommendation,
} from "@/domain/types";

/** O Rio não tem horário de verão desde 2019: BRT é sempre UTC−3. */
const RIO_OFFSET_MS = -3 * 60 * 60 * 1000;
const RIO_TZ = "America/Sao_Paulo";

export const RULE_TRIAGE_MODEL = "regra-triagem-v1";
export const MANUAL_DETECTOR = "manual";

export const KIND_LABEL: Record<EventKind, string> = {
  atraso: "Atraso",
  viagem_nao_saiu: "Viagem não saiu",
  desvio: "Desvio",
  comboio: "Comboio",
  buraco: "Buraco na operação (intervalo longo)",
  interdicao: "Interdição",
};
export const EVENT_KINDS = Object.keys(KIND_LABEL) as EventKind[];

export const MODE_LABEL: Record<SegmentMode, string> = { bus: "Ônibus", metro: "Metrô", vlt: "VLT", walk: "A pé" };
export const SEGMENT_MODES = Object.keys(MODE_LABEL) as SegmentMode[];

export const CLOSURE_KIND_LABEL: Record<ClosureKind, string> = { operator: "Operador", planned: "Prevista" };

export const VERDICT_LABEL: Record<HumanVerdict, string> = { aceitou: "Aceitou", ajustou: "Ajustou", rejeitou: "Rejeitou" };

export const MAX_RADIUS_METERS = 5000;
export const DEFAULT_RADIUS_METERS = 200;

/** Corredores do Rio para a demo: um clique preenche o local. */
export const RIO_PRESETS: readonly { id: string; label: string; location: LatLng }[] = [
  { id: "riachuelo", label: "Rua do Riachuelo / Lapa", location: { lat: -22.9139, lng: -43.185 } },
  { id: "vargas", label: "Av. Presidente Vargas", location: { lat: -22.9031, lng: -43.188 } },
  { id: "copacabana", label: "Copacabana", location: { lat: -22.9667, lng: -43.1867 } },
  { id: "maracana", label: "Maracanã", location: { lat: -22.9122, lng: -43.2302 } },
];

const dateTime = new Intl.DateTimeFormat("pt-BR", {
  timeZone: RIO_TZ,
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
const clockOnly = new Intl.DateTimeFormat("pt-BR", { timeZone: RIO_TZ, hour: "2-digit", minute: "2-digit" });

/** "sáb., 21/11, 11:08" no horário do Rio. Entrada inválida volta como veio. */
export function formatRio(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? iso : dateTime.format(ms);
}

/** "11:08" no horário do Rio. */
export function formatRioClock(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? iso : clockOnly.format(ms);
}

/** Instante → ISO 8601 com o fuso do Rio, como as APIs pedem ("2026-11-21T11:10:00-03:00"). */
export function toRioIso(ms: number): string {
  return `${new Date(ms + RIO_OFFSET_MS).toISOString().slice(0, 19)}-03:00`;
}

/** Valor de `<input type="datetime-local">` lido como hora do Rio → ISO com fuso. Vazio → undefined. */
export function localInputToRioIso(value: string): string | undefined {
  if (!value) return undefined;
  const withSeconds = value.length === 16 ? `${value}:00` : value.slice(0, 19);
  return Number.isNaN(Date.parse(`${withSeconds}-03:00`)) ? undefined : `${withSeconds}-03:00`;
}

/** Instantes da janela do replay, de `stepMinutes` em `stepMinutes`, incluindo as pontas. */
export function replaySteps(from: string, to: string, stepMinutes = 5): string[] {
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return [];
  const step = stepMinutes * 60_000;
  const steps: string[] = [];
  for (let t = start; t <= end; t += step) steps.push(toRioIso(t));
  if (steps.at(-1) !== toRioIso(end)) steps.push(toRioIso(end));
  return steps;
}

/** A evidência do detector traz relógios UTC ("14:05:12Z"); mostra no horário do Rio. */
export function evidenceToRio(evidence: string): string {
  return evidence.replace(/\b(\d{2}):(\d{2}):(\d{2})Z\b/g, (_, h: string, m: string, s: string) => {
    const hour = (Number(h) + 24 - 3) % 24;
    return `${String(hour).padStart(2, "0")}:${m}:${s}`;
  });
}

export const isReplayEvent = (event: TransitEvent) => event.detector !== MANUAL_DETECTOR;

/** Quem triou, para o selo do cartão. A regra de fallback nunca é chamada de IA. */
export function triageSource(model: string): { label: string; isAi: boolean } {
  return model === RULE_TRIAGE_MODEL ? { label: "Regra (fallback)", isAi: false } : { label: "Triagem IA", isAi: true };
}

export const percent = (value: number) => `${Math.round(value * 100)}%`;

/** O aviso que a decisão publica, pela tabela do README (vazio = nada publicado). */
export function previewFinalText(input: {
  verdict: HumanVerdict;
  recommendation: TriageRecommendation;
  suggestedText: string;
  description: string;
  text: string;
}): string {
  const text = input.text.trim();
  switch (input.verdict) {
    case "aceitou":
      return input.recommendation === "avisar" ? input.suggestedText || input.description : "";
    case "ajustou":
      return text;
    case "rejeitou":
      return input.recommendation === "nao_avisar" ? text || input.description : "";
  }
}

export type ClosureDraft = {
  radiusMeters: string;
  modes: SegmentMode[];
  lat: string;
  lng: string;
  /** Valor de `<input type="datetime-local">`, hora do Rio. */
  endsAt: string;
};

export type DecisionDraft = {
  verdict: HumanVerdict;
  text: string;
  withClosure: boolean;
  closure: ClosureDraft;
};

export type DecisionBody = {
  verdict: HumanVerdict;
  operator: string;
  text?: string;
  closure?: { radiusMeters: number; modes: SegmentMode[]; location?: LatLng; endsAt?: string };
};

export type Built<T> = { ok: true; body: T } | { ok: false; error: string };

export function initialDecisionDraft(record: EventRecord): DecisionDraft {
  return {
    verdict: "aceitou",
    text: "",
    withClosure: false,
    closure: {
      radiusMeters: String(DEFAULT_RADIUS_METERS),
      modes: ["bus"],
      lat: record.event.location ? String(record.event.location.lat) : "",
      lng: record.event.location ? String(record.event.location.lng) : "",
      endsAt: "",
    },
  };
}

/** Texto inicial do campo quando o operador escolhe "ajustou". */
export const adjustPrefill = (record: EventRecord) => record.triage.suggestedText || record.event.description;

function parseLocation(lat: string, lng: string): Built<LatLng | undefined> {
  if (!lat.trim() && !lng.trim()) return { ok: true, body: undefined };
  const location = { lat: Number(lat), lng: Number(lng) };
  if (!lat.trim() || !lng.trim() || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)
      || Math.abs(location.lat) > 90 || Math.abs(location.lng) > 180) {
    return { ok: false, error: "Local inválido: preencha latitude e longitude (ou use um atalho)." };
  }
  return { ok: true, body: location };
}

function parseRadius(value: string): Built<number> {
  const radius = Number(value);
  if (!Number.isFinite(radius) || radius <= 0 || radius > MAX_RADIUS_METERS) {
    return { ok: false, error: `Raio precisa estar entre 1 e ${MAX_RADIUS_METERS} m.` };
  }
  return { ok: true, body: Math.round(radius) };
}

export function buildDecisionBody(record: EventRecord, draft: DecisionDraft, operator: string): Built<DecisionBody> {
  const name = operator.trim();
  if (!name) return { ok: false, error: "Informe o nome do operador." };
  const text = draft.text.trim();
  if (draft.verdict === "ajustou" && !text) return { ok: false, error: "Ajustar exige o texto do aviso." };

  const body: DecisionBody = { verdict: draft.verdict, operator: name.slice(0, 60) };
  const sendsText = draft.verdict === "ajustou" || (draft.verdict === "rejeitou" && record.triage.recommendation === "nao_avisar");
  if (sendsText && text) body.text = text.slice(0, 240);

  if (draft.withClosure) {
    const published = previewFinalText({
      verdict: draft.verdict,
      recommendation: record.triage.recommendation,
      suggestedText: record.triage.suggestedText,
      description: record.event.description,
      text,
    });
    if (!published) return { ok: false, error: "Interdição só com aviso publicado: esta decisão não publica nada." };
    const radius = parseRadius(draft.closure.radiusMeters);
    if (!radius.ok) return radius;
    if (draft.closure.modes.length === 0) return { ok: false, error: "Escolha ao menos um modo para a interdição." };
    const location = parseLocation(draft.closure.lat, draft.closure.lng);
    if (!location.ok) return location;
    if (!location.body && !record.event.location) return { ok: false, error: "Evento sem local: escolha um atalho ou preencha lat/lng." };
    const endsAt = localInputToRioIso(draft.closure.endsAt);
    body.closure = {
      radiusMeters: radius.body,
      modes: draft.closure.modes,
      ...(location.body && { location: location.body }),
      ...(endsAt && { endsAt }),
    };
  }
  return { ok: true, body };
}

export type ManualEventDraft = {
  kind: EventKind;
  line: string;
  description: string;
  evidence: string;
  vehicleId: string;
  stopId: string;
  lat: string;
  lng: string;
};

export type ManualEventBody = {
  kind: EventKind;
  description: string;
  line?: string;
  evidence?: string;
  vehicleId?: string;
  stopId?: string;
  location?: LatLng;
};

export function buildManualEventBody(draft: ManualEventDraft): Built<ManualEventBody> {
  const description = draft.description.trim();
  if (!description) return { ok: false, error: "Descreva o evento." };
  if (description.length > 300) return { ok: false, error: "Descrição tem até 300 caracteres." };
  const location = parseLocation(draft.lat, draft.lng);
  if (!location.ok) return location;
  const optional = (value: string, max: number) => value.trim().slice(0, max) || undefined;
  const body: ManualEventBody = { kind: draft.kind, description };
  const line = optional(draft.line, 20);
  const evidence = optional(draft.evidence, 300);
  const vehicleId = optional(draft.vehicleId, 20);
  const stopId = optional(draft.stopId, 40);
  if (line) body.line = line;
  if (evidence) body.evidence = evidence;
  if (vehicleId) body.vehicleId = vehicleId;
  if (stopId) body.stopId = stopId;
  if (location.body) body.location = location.body;
  return { ok: true, body };
}

export type StandaloneClosureDraft = ClosureDraft & { kind: ClosureKind; reason: string };

export function buildClosureBody(draft: StandaloneClosureDraft, operator: string): Built<NewClosure> {
  const reason = draft.reason.trim();
  if (!reason) return { ok: false, error: "Escreva o motivo, que aparece para o passageiro." };
  if (reason.length > 200) return { ok: false, error: "Motivo tem até 200 caracteres." };
  if (draft.modes.length === 0) return { ok: false, error: "Escolha ao menos um modo." };
  const radius = parseRadius(draft.radiusMeters);
  if (!radius.ok) return radius;
  const location = parseLocation(draft.lat, draft.lng);
  if (!location.ok) return location;
  if (!location.body) return { ok: false, error: "Escolha um atalho de local ou preencha lat/lng." };
  const endsAt = localInputToRioIso(draft.endsAt);
  const approvedBy = operator.trim().slice(0, 60);
  return {
    ok: true,
    body: {
      kind: draft.kind,
      reason,
      modes: draft.modes,
      zone: { center: location.body, radiusMeters: radius.body },
      ...(endsAt && { endsAt }),
      ...(approvedBy && { approvedBy }),
    },
  };
}
