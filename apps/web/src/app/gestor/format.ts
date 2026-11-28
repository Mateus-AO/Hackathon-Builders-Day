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

export const RECOMMENDATION_LABEL: Record<TriageRecommendation, string> = { avisar: "Avisar", nao_avisar: "Não avisar" };

/** Selo curto do item da fila: quem triou, o que recomendou e com que confiança (a do triador, não a do detector). */
export function triageBadge(triage: { model: string; recommendation: TriageRecommendation; confidence: number }): string {
  const who = triageSource(triage.model).isAi ? "IA" : "Regra";
  return `${who}: ${RECOMMENDATION_LABEL[triage.recommendation].toLowerCase()} · ${percent(triage.confidence)}`;
}

/** Como o texto do aviso entra na decisão: `required` exige, `optional` aceita vazio, `none` nem mostra o campo. */
export type TextMode = "required" | "optional" | "none";

export type VerdictOption = {
  verdict: HumanVerdict;
  /** Rótulo pelo resultado para o passageiro, não pelo nome da ação. */
  label: string;
  /** O que o passageiro recebe, visível antes do clique. */
  effect: string;
  /** Esta decisão publica um aviso (só então cabe criar interdição junto). */
  publishes: boolean;
  text: TextMode;
};

/** As três escolhas do operador e o efeito de cada uma, que depende do que a IA recomendou (tabela do README). */
export function verdictOptions(recommendation: TriageRecommendation): VerdictOption[] {
  const adjust: VerdictOption = {
    verdict: "ajustou",
    label: "Avisar com outro texto",
    effect: "Você escreve o aviso e o passageiro recebe exatamente esse texto.",
    publishes: true,
    text: "required",
  };
  if (recommendation === "avisar") {
    return [
      { verdict: "aceitou", label: "Publicar o aviso sugerido", effect: "O passageiro recebe o texto sugerido pela IA.", publishes: true, text: "none" },
      adjust,
      { verdict: "rejeitou", label: "Não avisar", effect: "Nada é publicado ao passageiro.", publishes: false, text: "none" },
    ];
  }
  return [
    { verdict: "aceitou", label: "Não avisar o passageiro", effect: "Nada é publicado ao passageiro.", publishes: false, text: "none" },
    adjust,
    {
      verdict: "rejeitou",
      label: "Avisar mesmo assim",
      effect: "O passageiro recebe o seu texto, ou a descrição do evento se você deixar o campo vazio.",
      publishes: true,
      text: "optional",
    },
  ];
}

/** Nome do ponto sem o jargão do GTFS: "BRS 1,2,3,I: Duvivier" → "Duvivier", "Estação Penha :: Norte" → "Estação Penha". Aceita também um trecho de texto. */
export function cleanStopName(raw: string): string {
  return raw
    .replace(/\b(?:Ponto Final|Ponto Regulador|BRS [0-9A-Za-z,]+):\s*/g, "")
    .replace(/\s+::\s+[^,.;]+/g, "")
    .trim();
}

const replayDateFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: RIO_TZ, weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });

/**
 * O servidor prefixa o motivo da interdição vinda do replay com `[Replay AAAA-MM-DD] `.
 * Separa o prefixo (data legível, "sáb., 21/11/2026") do texto que o passageiro lê.
 */
export function parseClosureReason(reason: string): { replayDate?: string; text: string } {
  const match = /^\[Replay (\d{4}-\d{2}-\d{2})\]\s*/.exec(reason);
  if (!match) return { text: reason };
  const ms = Date.parse(`${match[1]}T12:00:00-03:00`);
  return { ...(!Number.isNaN(ms) && { replayDate: replayDateFormat.format(ms) }), text: reason.slice(match[0].length) };
}

/** "Comboio · Linha 483": o evento em palavras, no lugar do id, para tabelas e listas. */
export function eventLabel(event: Pick<TransitEvent, "kind" | "line">): string {
  return `${KIND_LABEL[event.kind].replace(/\s*\(.*\)$/, "")}${event.line ? ` · Linha ${event.line}` : ""}`;
}

/** Valor de uma célula do CSV em palavras (a prévia traduz; o arquivo baixado fica como está). `row` traz as outras células da mesma linha. */
export function csvCellLabel(column: string, value: string, row: Record<string, string> = {}): string {
  switch (column) {
    case "tipo": return KIND_LABEL[value as EventKind] ?? value;
    case "confianca": return value !== "" && Number.isFinite(Number(value)) ? percent(Number(value)) : value;
    case "recomendacao": return RECOMMENDATION_LABEL[value as TriageRecommendation] ?? value;
    case "decisao_humana": return VERDICT_LABEL[value as HumanVerdict] ?? value;
    case "modelo_detector": return value === MANUAL_DETECTOR ? "Manual" : value;
    case "texto_final": return value ? cleanStopName(value) : "Nada publicado";
    case "detectado_em": return value && !Number.isNaN(Date.parse(value)) ? `${formatRio(value)} · ${row.modelo_detector === MANUAL_DETECTOR ? "hora real" : "simulado"}` : value;
    default: return value;
  }
}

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

/**
 * Ordem da fila: pendentes antes dos decididos; entre os pendentes, quem a IA manda avisar vem primeiro
 * e, dentro de cada grupo, a maior confiança do evento. Decididos: o mais recente primeiro.
 * Não muda o array recebido.
 */
export function sortQueue(records: readonly EventRecord[]): EventRecord[] {
  const rank = (r: EventRecord) => (r.triage.recommendation === "avisar" ? 0 : 1);
  return [...records].sort((a, b) => {
    if (a.decision && b.decision) return Date.parse(b.decision.decidedAt) - Date.parse(a.decision.decidedAt) || a.event.id.localeCompare(b.event.id);
    if (a.decision || b.decision) return a.decision ? 1 : -1;
    return rank(a) - rank(b) || b.event.confidence - a.event.confidence || a.event.id.localeCompare(b.event.id);
  });
}

const EARTH_RADIUS_M = 6_371_000;
/** Distância em metros entre dois pontos (haversine). */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** O lugar conhecido mais próximo do ponto, se estiver a até `maxMeters`; senão `undefined`. */
export function nearestPlace<P extends { location: LatLng }>(places: readonly P[], point: LatLng, maxMeters: number): { place: P; meters: number } | undefined {
  let best: { place: P; meters: number } | undefined;
  for (const place of places) {
    const meters = distanceMeters(place.location, point);
    if (meters <= maxMeters && (!best || meters < best.meters)) best = { place, meters };
  }
  return best;
}

/** Link do OpenStreetMap centrado no ponto. */
export const mapUrl = ({ lat, lng }: LatLng) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;

/** Cabeçalhos dos CSVs da Trilha 1 em português legível (o arquivo baixado mantém os nomes originais). */
export const CSV_COLUMN_LABEL: Record<string, string> = {
  id_evento: "Evento",
  detectado_em: "Detectado em",
  tipo: "Tipo",
  servico: "Linha",
  confianca: "Confiança",
  modelo_detector: "Detector",
  recomendacao: "IA recomendou",
  decisao_humana: "Decisão",
  operador: "Operador",
  texto_final: "Aviso publicado",
};

export type ClosureDraft = {
  radiusMeters: string;
  modes: SegmentMode[];
  lat: string;
  lng: string;
  /** Valor de `<input type="datetime-local">`, hora do Rio. */
  endsAt: string;
};

export type DecisionDraft = {
  /** `null` até o operador clicar: nenhuma decisão nasce marcada. */
  verdict: HumanVerdict | null;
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
    verdict: null,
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
  const { verdict } = draft;
  if (!verdict) return { ok: false, error: "Escolha uma decisão" };
  const text = draft.text.trim();
  if (verdict === "ajustou" && !text) return { ok: false, error: "Ajustar exige o texto do aviso." };

  const body: DecisionBody = { verdict, operator: name.slice(0, 60) };
  const option = verdictOptions(record.triage.recommendation).find((o) => o.verdict === verdict)!;
  if (option.text !== "none" && text) body.text = text.slice(0, 240);

  if (draft.withClosure) {
    if (!option.publishes) return { ok: false, error: "Interdição só com aviso publicado: esta decisão não publica nada." };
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
