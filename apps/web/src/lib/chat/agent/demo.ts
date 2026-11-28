import type { RankCategory, RankedRoute } from "@/domain/types";
import { lookupPlace } from "../places";
import type { Extraction, PlaceMention } from "../schema";
import type { AgentProvider, ExplainInput, ExtractInput } from "./types";

const CONNECTOR = String.raw`(?:pra|para|pro|até|ate|ao|à|a|na|no)`;
const FROM_TO = new RegExp(String.raw`\b(?:de|da|do|desde|saindo d[eoa])\s+(.+?)\s+${CONNECTOR}\s+(.+)$`, "i");
const TO_FROM = new RegExp(String.raw`\b(?:chego em|chegar em|${CONNECTOR})\s+(.+?)\s+(?:saindo d[eoa]|partindo d[eoa])\s+(.+)$`, "i");
// "pra X do Y" sem "saindo": só divide se "X do Y" inteiro não for um lugar do catálogo (Ilha do Governador).
const TO_FROM_BARE = new RegExp(String.raw`\b(?:chego em|chegar em|${CONNECTOR})\s+((.+?)\s+(?:de|da|do)\s+(.+))$`, "i");
const ORIGIN_ONLY = /\b(?:saio|sair|saindo|parto|partindo|estou|tô|to|t[oô] aqui)\s+(?:de|da|do|em|no|na)\s+(.+)$/i;
const DESTINATION_ONLY = new RegExp(String.raw`\b(?:ir|vou|chegar|levar|ir até|ir ate|como chego)?\s*${CONNECTOR}\s+(.+)$`, "i");

const PREFERENCE_WORDS: readonly [RegExp, RankCategory][] = [
  [/r[aá]pid|logo|pressa|urgente/i, "fastest"],
  [/barat|econ[oô]m|grana|dinheiro/i, "cheapest"],
  [/segur|tranquil|evitar risco/i, "safest"],
];

function mention(raw: string | undefined): PlaceMention | null {
  const name = raw
    ?.replace(/[?!.,;]+$/g, "")
    .replace(/^(?:chegar|ir)\s+(?:n[oa]|em|pr[oa]|para(?:\s+[oa])?|at[eé]|ao|à)\s+/i, "")
    .replace(/\b(por favor|agora|hoje|rapidinho)\b/gi, "")
    .trim();
  return name ? { name, lat: null, lng: null } : null;
}

/** Lê o pedido por regras simples, sem modelo. */
export function extractByRules({ text, awaiting }: ExtractInput): Extraction {
  const clean = text.trim();
  const preferences = PREFERENCE_WORDS.filter(([pattern]) => pattern.test(clean)).map(([, category]) => category);
  const fromTo = FROM_TO.exec(clean);
  if (fromTo) return { origin: mention(fromTo[1]), destination: mention(fromTo[2]), preferences };
  const toFrom = TO_FROM.exec(clean);
  if (toFrom) return { origin: mention(toFrom[2]), destination: mention(toFrom[1]), preferences };
  const bare = TO_FROM_BARE.exec(clean);
  const whole = mention(bare?.[1]);
  if (bare && !(whole && lookupPlace(whole.name))) return { origin: mention(bare[3]), destination: mention(bare[2]), preferences };
  const originOnly = ORIGIN_ONLY.exec(clean);
  if (originOnly) return { origin: mention(originOnly[1]), destination: null, preferences };
  const destinationOnly = DESTINATION_ONLY.exec(clean);
  if (destinationOnly) return { origin: null, destination: mention(destinationOnly[1]), preferences };
  // Resposta curta a uma pergunta ("Tijuca"): é o que estava faltando.
  if (awaiting && clean.split(/\s+/).length <= 6) {
    return awaiting === "origin"
      ? { origin: mention(clean), destination: null, preferences }
      : { origin: null, destination: mention(clean), preferences };
  }
  return { origin: null, destination: null, preferences };
}

const CATEGORY_LABEL: Record<RankCategory, string> = {
  fastest: "Mais rápida",
  cheapest: "Mais barata",
  safest: "Mais segura",
};

const MODE_LABEL = { bus: "ônibus", metro: "metrô", vlt: "VLT" } as const;

function formatFare(cents: number): string {
  return `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;
}

function describeRoute(route: RankedRoute): string {
  const minutes = Math.max(1, Math.round(route.durationSeconds / 60));
  const legs = route.segments.flatMap((s) => {
    if (s.mode === "walk") return [];
    const label = MODE_LABEL[s.mode];
    return [s.line.toLowerCase().startsWith(label.toLowerCase()) ? s.line : `${label} ${s.line}`];
  });
  const how = legs.length ? `de ${[...new Set(legs)].join(", depois ")}` : "a pé";
  const why = route.reasons[0] ? ` ${route.reasons[0].replace(/\.+$/, "")}.` : "";
  return `${CATEGORY_LABEL[route.category]}: ${minutes} min, ${formatFare(route.fareCents)}, ${how}.${why}`;
}

/** Explicação montada com os dados das rotas, sem modelo. */
export function explainByTemplate({ routes, avoidedClosures, signalSource }: ExplainInput): string {
  if (routes.length === 0) return "Não encontrei rota de transporte público para esse trajeto agora.";
  const lines = routes.map(describeRoute);
  if (avoidedClosures.length) {
    lines.push(`Desviei de ${avoidedClosures.length} trecho(s) bloqueado(s): ${avoidedClosures[0]!.reasons[0] ?? "interdição"}.`);
  }
  if (signalSource === "stub") lines.push("Os bloqueios e riscos desta demonstração são simulados.");
  return lines.join("\n");
}

export const demoProvider: AgentProvider = {
  name: "demo",
  async extract(input) {
    return extractByRules(input);
  },
  async explain(input) {
    return explainByTemplate(input);
  },
};
