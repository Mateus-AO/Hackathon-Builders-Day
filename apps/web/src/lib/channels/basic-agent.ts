import type { Place, RankCategory, RouteRequest } from "@/domain/types";
import { planRoutesDetailed, type RoutingResult } from "@/lib/routing";
import { normalizeText, resolvePlace } from "./places";
import type { AgentTurn, PassengerAgent, PassengerInput } from "./types";

/**
 * Rule-based passenger agent: extracts origin, destination and preferences from informal
 * Portuguese with fixed patterns and the Rio gazetteer. Stand-in until the AI agent (#13).
 */

const DEFAULT_MEMORY_TTL_MS = 15 * 60 * 1000;
const RIO_UTC_OFFSET_MS = -3 * 60 * 60 * 1000;

const HELP_MESSAGE =
  "Oi! 👋 Eu te ajudo a achar o melhor caminho de ônibus, metrô, BRT e VLT no Rio. " +
  'Me diga de onde e para onde você vai, por exemplo: "de Copacabana para o Maracanã". ' +
  "Você também pode compartilhar sua localização 📍 e dizer só o destino. " +
  'Se quiser, peça a opção "mais rápida", "mais barata" ou "mais segura".';
const ASK_ORIGIN =
  "De onde você vai sair? Manda o nome do bairro/estação ou compartilha sua localização 📍";
const ASK_DESTINATION = "Para onde você quer ir? Manda o nome do bairro, estação ou ponto conhecido.";
const PLAN_ERROR_MESSAGE =
  "Tive um problema para calcular a rota agora 😕 Tente de novo em instantes.";
const PREFERENCE_LABELS: Record<RankCategory, string> = {
  fastest: "a mais rápida",
  cheapest: "a mais barata",
  safest: "a mais segura",
};

// ---------------------------------------------------------------------------
// Text understanding
// ---------------------------------------------------------------------------

type Word = { readonly raw: string; readonly norm: string };
type Phrase = { readonly display: string; readonly place: Place | undefined };

type ParsedText =
  | { kind: "route"; origin: Place; destination: Place }
  | { kind: "destination"; destination: Place }
  | { kind: "origin"; origin: Place }
  | { kind: "place"; place: Place }
  /** `bare`: the text had no trip structure at all (no "de"/"para"/"saindo de"...). */
  | { kind: "unknown"; phrases: string[]; bare: boolean }
  | { kind: "help" }
  | { kind: "empty" };

type ParsedRequest = ParsedText & { preferences: RankCategory[] };

const PREFERENCE_WORDS: Record<string, RankCategory> = {
  barato: "cheapest",
  barata: "cheapest",
  baratos: "cheapest",
  baratas: "cheapest",
  baratinho: "cheapest",
  baratinha: "cheapest",
  economico: "cheapest",
  economica: "cheapest",
  rapido: "fastest",
  rapida: "fastest",
  rapidos: "fastest",
  rapidas: "fastest",
  rapidinho: "fastest",
  rapidinha: "fastest",
  ligeiro: "fastest",
  seguro: "safest",
  segura: "safest",
  seguros: "safest",
  seguras: "safest",
  seguranca: "safest",
};

const ORIGIN_MARKERS = new Set(["de", "da", "do", "dos", "das", "desde"]);
const DEST_MARKERS = new Set(["para", "pra", "pro", "pras", "pros", "p", "ate", "ao", "aos", "a", "as"]);
const STRONG_DEST_MARKERS = new Set(["para", "pra", "pro", "pras", "pros", "p", "ate"]);
/** "no"/"na"/"em" only mark a destination right after a motion verb ("como chego no Maracanã"). */
const LOOSE_DEST_MARKERS = new Set(["no", "na", "nos", "nas", "em", "ao", "aos", "a", "as"]);
const MOTION_VERBS = new Set(["chego", "chegar", "chega", "ir", "vou", "vai", "indo", "levar", "leva"]);
const ORIGIN_VERBS = new Set(["saindo", "partindo", "vindo", "saio", "sair", "sai", "parto", "partir", "venho"]);
const ORIGIN_ONLY_PREFIX =
  /^(?:eu )?(?:(?:estou|to|tou|fico|moro|aqui) (?:em|no|na|nos|nas)|(?:saindo|partindo|vindo|saio|parto|sai|vou sair) (?:de|da|do|dos|das)|de|da|do|dos|das|desde) /;
const LEADING_ARTICLES = new Set(["o", "a", "os", "as"]);
const HELP_PATTERN =
  /^(?:oi+e?|ola|opa|eai|e ai|hey|hi|hello|bom dia|boa tarde|boa noite|tudo bem|ajuda|help|menu|inicio|comecar|start|socorro|como funciona|obrigad[oa]|valeu)\b/;

function tokenize(text: string): Word[] {
  return text
    .replace(/->|=>|→|➡️?/g, " para ")
    .split(/\s+/)
    .map((raw) => ({ raw: raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""), norm: normalizeText(raw) }))
    .filter((word) => word.norm !== "");
}

/** Pulls out "mais barato"/"rápido"/"seguro" in the order they appear and drops those words. */
function extractPreferences(words: readonly Word[]): { preferences: RankCategory[]; rest: Word[] } {
  const preferences: RankCategory[] = [];
  const rest: Word[] = [];
  for (const word of words) {
    const category = PREFERENCE_WORDS[word.norm];
    if (!category) {
      rest.push(word);
      continue;
    }
    if (!preferences.includes(category)) preferences.push(category);
    if (rest[rest.length - 1]?.norm === "mais") rest.pop();
  }
  return { preferences, rest };
}

function phrase(words: readonly Word[]): Phrase {
  let start = 0;
  while (start < words.length - 1 && LEADING_ARTICLES.has(words[start]!.norm)) start++;
  const display = words
    .slice(start)
    .map((w) => w.raw)
    .join(" ");
  return { display, place: resolvePlace(words.map((w) => w.norm).join(" ")) };
}

function isDestMarkerAt(words: readonly Word[], j: number): boolean {
  const norm = words[j]!.norm;
  if (STRONG_DEST_MARKERS.has(norm)) return true;
  return LOOSE_DEST_MARKERS.has(norm) && j > 0 && MOTION_VERBS.has(words[j - 1]!.norm);
}

function unresolved(...phrases: Phrase[]): string[] {
  return phrases.filter((p) => !p.place).map((p) => p.display);
}

function parseTrip(words: readonly Word[]): ParsedText {
  const n = words.length;
  if (n === 0) return { kind: "empty" };
  let firstStructured: [origin: Phrase, destination: Phrase] | undefined;

  // "de X para Y", "saindo da X até a Y", "do X ao Y"
  for (let i = 0; i < n; i++) {
    if (!ORIGIN_MARKERS.has(words[i]!.norm)) continue;
    for (let j = i + 2; j < n - 1; j++) {
      if (!DEST_MARKERS.has(words[j]!.norm)) continue;
      const origin = phrase(words.slice(i + 1, j));
      const destination = phrase(words.slice(j + 1));
      firstStructured ??= [origin, destination];
      if (origin.place && destination.place) {
        return { kind: "route", origin: origin.place, destination: destination.place };
      }
    }
  }

  // "como chego no Y saindo de X", "quero ir pra Y partindo da X"
  for (let j = 0; j < n; j++) {
    if (!isDestMarkerAt(words, j)) continue;
    for (let i = j + 3; i < n - 1; i++) {
      if (!ORIGIN_MARKERS.has(words[i]!.norm) || !ORIGIN_VERBS.has(words[i - 1]!.norm)) continue;
      const destination = phrase(words.slice(j + 1, i - 1));
      const origin = phrase(words.slice(i + 1));
      firstStructured ??= [origin, destination];
      if (origin.place && destination.place) {
        return { kind: "route", origin: origin.place, destination: destination.place };
      }
    }
  }

  // "Botafogo -> Lapa", "estou na Lapa, quero ir pra Copacabana"
  for (let j = 1; j < n - 1; j++) {
    if (!isDestMarkerAt(words, j)) continue;
    const origin = phrase(words.slice(0, j));
    const destination = phrase(words.slice(j + 1));
    if (origin.place && destination.place) {
      return { kind: "route", origin: origin.place, destination: destination.place };
    }
  }

  if (firstStructured) return { kind: "unknown", phrases: unresolved(...firstStructured), bare: false };

  // "quero ir pra Lapa", "como chego no Maracanã?"
  let firstDestination: Phrase | undefined;
  for (let j = 0; j < n - 1; j++) {
    if (!isDestMarkerAt(words, j)) continue;
    const destination = phrase(words.slice(j + 1));
    if (destination.place) return { kind: "destination", destination: destination.place };
    firstDestination ??= destination;
  }
  if (firstDestination) return { kind: "unknown", phrases: [firstDestination.display], bare: false };

  // "saindo de Copacabana", "estou na Tijuca"
  const originOnly = ORIGIN_ONLY_PREFIX.exec(words.map((w) => w.norm).join(" "));
  if (originOnly) {
    const prefixWordCount = originOnly[0].trim().split(" ").length;
    const origin = phrase(words.slice(prefixWordCount));
    if (origin.place) return { kind: "origin", origin: origin.place };
    return { kind: "unknown", phrases: [origin.display], bare: false };
  }

  // "Maracanã"
  const bare = phrase(words);
  if (bare.place) return { kind: "place", place: bare.place };
  if (HELP_PATTERN.test(words.map((w) => w.norm).join(" "))) return { kind: "help" };
  return { kind: "unknown", phrases: [bare.display], bare: true };
}

function parsePassengerText(text: string): ParsedRequest {
  const { preferences, rest } = extractPreferences(tokenize(text));
  return { ...parseTrip(rest), preferences };
}

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

type PendingTrip = {
  /** What we already know; the other end is what we asked for. */
  readonly role: "origin" | "destination";
  readonly place: Place;
  readonly preferences: RankCategory[];
  readonly expiresAt: number;
};

export type BasicPassengerAgentDeps = {
  plan?: (req: RouteRequest) => Promise<RoutingResult>;
  now?: () => Date;
  /** How long a half-finished request (e.g. destination without origin) is remembered. */
  memoryTtlMs?: number;
};

/** ISO 8601 in Rio's fixed -03:00 offset, e.g. `2026-11-28T10:00:00-03:00`. */
function toRioIso(date: Date): string {
  return `${new Date(date.getTime() + RIO_UTC_OFFSET_MS).toISOString().slice(0, 19)}-03:00`;
}

function placeName(place: Place): string {
  return place.name ?? "o local informado";
}

function unknownPlaceMessage(phrases: readonly string[]): string {
  const quoted = phrases.map((p) => `"${p}"`).join(" nem ");
  return (
    `Não reconheci ${quoted || "o local"}. Tente o nome de um bairro, estação ou ponto conhecido ` +
    "(ex.: Copacabana, Central do Brasil, Maracanã)."
  );
}

function summary(origin: Place, destination: Place, result: RoutingResult, preferences: readonly RankCategory[]): string {
  const count = new Set(result.routes.map((r) => r.id)).size;
  const options = count === 1 ? "1 opção" : `${count} opções`;
  const line = `Encontrei ${options} de ${placeName(origin)} até ${placeName(destination)}.`;
  const first = preferences[0];
  return first && count > 1 ? `${line} Coloquei primeiro ${PREFERENCE_LABELS[first]}.` : line;
}

export function createBasicPassengerAgent(deps: BasicPassengerAgentDeps = {}): PassengerAgent {
  const plan = deps.plan ?? ((req: RouteRequest) => planRoutesDetailed(req));
  const now = deps.now ?? (() => new Date());
  const memoryTtlMs = deps.memoryTtlMs ?? DEFAULT_MEMORY_TTL_MS;
  const memory = new Map<string, PendingTrip>();

  function recall(conversationId: string): PendingTrip | undefined {
    const pending = memory.get(conversationId);
    if (pending && now().getTime() >= pending.expiresAt) {
      memory.delete(conversationId);
      return undefined;
    }
    return pending;
  }

  function remember(
    conversationId: string,
    role: PendingTrip["role"],
    place: Place,
    preferences: RankCategory[],
  ): void {
    memory.set(conversationId, { role, place, preferences, expiresAt: now().getTime() + memoryTtlMs });
  }

  async function planTrip(
    input: PassengerInput,
    origin: Place,
    destination: Place,
    preferences: RankCategory[],
  ): Promise<AgentTurn> {
    if (origin.name && origin.name === destination.name) {
      return {
        message: `Origem e destino parecem ser o mesmo lugar (${origin.name}). Para onde você quer ir?`,
      };
    }

    const request: RouteRequest = {
      origin,
      destination,
      departAt: input.at ?? toRioIso(now()),
      ...(preferences.length > 0 ? { preferences } : {}),
    };

    let result: RoutingResult;
    try {
      result = await plan(request);
    } catch {
      return { message: PLAN_ERROR_MESSAGE };
    }
    memory.delete(input.conversationId);

    if (result.routes.length === 0) {
      return {
        message:
          `Não encontrei rota de transporte público entre ${placeName(origin)} e ${placeName(destination)}. ` +
          "Tente um ponto de partida ou destino próximo.",
        request,
        result,
      };
    }
    return { message: summary(origin, destination, result, preferences), request, result };
  }

  return async function basicPassengerAgent(input: PassengerInput): Promise<AgentTurn> {
    const { conversationId } = input;
    const pending = recall(conversationId);
    const here: Place | undefined = input.location
      ? { name: "Sua localização", location: input.location }
      : undefined;
    const parsed = parsePassengerText(input.text ?? "");
    const preferences = parsed.preferences.length > 0 ? parsed.preferences : (pending?.preferences ?? []);
    const pendingOrigin = pending?.role === "origin" ? pending.place : undefined;
    const pendingDestination = pending?.role === "destination" ? pending.place : undefined;

    const askOrigin = (destination: Place): AgentTurn => {
      remember(conversationId, "destination", destination, preferences);
      return { message: `Beleza, destino: ${placeName(destination)}. ${ASK_ORIGIN}` };
    };
    const askDestination = (origin: Place): AgentTurn => {
      remember(conversationId, "origin", origin, preferences);
      const from = origin === here ? "Recebi sua localização 📍" : `Saindo de ${placeName(origin)}.`;
      return { message: `${from} ${ASK_DESTINATION}` };
    };

    switch (parsed.kind) {
      case "route":
        return planTrip(input, parsed.origin, parsed.destination, preferences);

      case "destination": {
        const origin = here ?? pendingOrigin;
        return origin ? planTrip(input, origin, parsed.destination, preferences) : askOrigin(parsed.destination);
      }

      case "origin":
        return pendingDestination
          ? planTrip(input, parsed.origin, pendingDestination, preferences)
          : askDestination(parsed.origin);

      case "place": {
        if (pendingDestination) return planTrip(input, parsed.place, pendingDestination, preferences);
        const origin = here ?? pendingOrigin;
        return origin ? planTrip(input, origin, parsed.place, preferences) : askOrigin(parsed.place);
      }

      case "empty":
        if (!here) return { message: HELP_MESSAGE };
        return pendingDestination
          ? planTrip(input, here, pendingDestination, preferences)
          : askDestination(here);

      case "help":
        return { message: HELP_MESSAGE };

      case "unknown":
        if (parsed.bare && !pending) return { message: HELP_MESSAGE };
        return { message: unknownPlaceMessage(parsed.phrases) };
    }
  };
}
