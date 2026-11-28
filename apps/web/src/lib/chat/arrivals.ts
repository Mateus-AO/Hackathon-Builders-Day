import type { LatLng, Stop } from "@/domain/types";
import { ARRIVALS_LABEL, ARRIVALS_SNAPSHOT, type ArrivalsSnapshot } from "@/lib/arrivals";
import { getDefaultRioGraph, type TransitGraph } from "@/lib/routing";
import { normalizePlaceName } from "./places";

/** "Quando chega o 006 no ponto X?": linha (se citada) e o lugar do ponto (se citado). */
export type ArrivalQuestion = { line: string | null; stop: string | null };

const ASKS_WHEN = /\b(quando|que horas|qual hora|quanto tempo|quanto falta|quantos minutos|pr[oó]xim[oa]|demora|t[aá] chegando|vai passar)\b/i;
const ARRIVES = /\b(cheg\w*|pass\w*|vem|vindo|demora\w*|falta\w*|pr[oó]xim[oa])\b/i;
const LINE = /\b(?:linha|[oô]nibus|busao|busão|brt|o|a|do|da|pro|pra)\s+([a-z]{0,4}\d{1,4}[a-z]?)\b/i;
const STOP = /\b(?:no ponto(?: d[eoa])?|na parada(?: d[eoa])?|na esta[çc][aã]o|no|na|em|perto d[eoa])\s+(.+?)\s*[?!.]*$/i;
/** "...no ponto X eu já sei pra onde vou": o nome do ponto acaba antes da frase seguinte. */
const STOP_TAIL = /\s+(?:eu|que|porque|pq|pois|mas|j[aá]|obrigad[oa])(?=\s|$).*$/i;
const HERE = /^(aqui|onde estou|meu ponto|esse ponto|este ponto)$/i;
const ABOUT_A_BUS = /\b(aqui|[oô]nibus|busao|busão)\b/i;

const NEARBY_METERS = 600;

/** Lê a pergunta por regras, sem modelo: só dispara com "quando/próximo" e "chega/passa". */
export function parseArrivalQuestion(text: string): ArrivalQuestion | null {
  const clean = text.trim();
  if (!ASKS_WHEN.test(clean) || !ARRIVES.test(clean)) return null;
  const line = LINE.exec(clean)?.[1]?.toUpperCase() ?? null;
  let stop = STOP.exec(clean)?.[1]?.replace(STOP_TAIL, "").trim() || null;
  if (stop && line && normalizePlaceName(stop) === normalizePlaceName(line)) stop = null;
  if (stop && HERE.test(stop)) stop = null;
  if (!line && !stop && !ABOUT_A_BUS.test(clean)) return null;
  return { line, stop };
}

/** "6" e "006" são a mesma linha no letreiro; o GTFS do Rio usa os zeros. */
function lineCandidates(line: string): string[] {
  return /^\d{1,2}$/.test(line) ? [line, line.padStart(3, "0")] : [line];
}

function minutes(seconds: number): string {
  const m = Math.round(seconds / 60);
  return m < 1 ? "menos de 1 min" : `${m} min`;
}

type Found = { stop: Stop; distanceMeters?: number };

export type ArrivalAnswer = { found: boolean; message: string };

/**
 * Responde com as previsões do modelo para o ponto: por nome de parada servida
 * pela linha, ou pela parada mais próxima de `location` que tenha previsão.
 */
export function answerArrivalQuestion(
  question: ArrivalQuestion,
  where: { location?: LatLng; placeName?: string },
  deps: { graph?: TransitGraph; snapshot?: ArrivalsSnapshot } = {},
): ArrivalAnswer {
  const graph = deps.graph ?? getDefaultRioGraph();
  const snapshot = deps.snapshot ?? ARRIVALS_SNAPSHOT;
  const lines = question.line ? new Set(lineCandidates(question.line)) : undefined;
  /** Linhas pedidas (ou todas) com previsão na parada, da chegada mais próxima para a mais distante. */
  const rowsAt = (stopId: string) =>
    Object.entries(snapshot.stops[stopId] ?? {})
      .filter(([line, seconds]) => seconds.length > 0 && (!lines || lines.has(line)))
      .map(([line, seconds]) => ({ line, seconds }))
      .sort((a, b) => a.seconds[0]! - b.seconds[0]!);
  const served = (stopId: string) => rowsAt(stopId).length > 0;

  let found: Found | undefined;
  if (question.stop) {
    const key = normalizePlaceName(question.stop);
    if (key.length >= 4) {
      const stop = graph.stops.find((s) => served(s.stopId) && normalizePlaceName(s.name).includes(key));
      if (stop) found = { stop };
    }
  }
  if (!found && where.location) {
    const near = graph.spatialIndex
      .findNearby(where.location, NEARBY_METERS, 40)
      .filter((n) => served(n.stop.stopId))
      .sort((a, b) => a.distanceMeters - b.distanceMeters)[0];
    if (near) found = { stop: near.stop, distanceMeters: near.distanceMeters };
  }

  const label = question.line ? `a linha ${question.line}` : "ônibus";
  if (!found) {
    const place = question.stop ?? where.placeName ?? (where.location ? "você" : undefined);
    const message = place
      ? `Não tenho previsão do modelo para ${label} perto de ${place}.`
      : `Em qual ponto? Diga o nome ou mande sua localização junto com a pergunta sobre ${label}.`;
    return { found: false, message: `${message}\n${ARRIVALS_LABEL}.` };
  }

  const distance =
    found.distanceMeters !== undefined && found.distanceMeters >= 30
      ? ` (a ${Math.round(found.distanceMeters / 10) * 10} m de ${where.placeName ?? "você"})`
      : "";
  const header = `Ponto ${found.stop.name}${distance}:`;
  const body = rowsAt(found.stop.stopId).slice(0, 4).map(({ line, seconds }) => {
    const [next, ...later] = seconds;
    const then = later.length ? `, depois em ${later.map(minutes).join(" e ")}` : "";
    return `${line}: próximo em ${minutes(next!)}${then}.`;
  });
  return { found: true, message: [header, ...body, `${ARRIVALS_LABEL}.`].join("\n") };
}
