import type {
  RankCategory,
  RankedRoute,
  RouteRequest,
  RouteSegment,
  TransitSignal,
  TransitSignalProvider,
} from "@/domain/types";
import { ARRIVALS_LABEL, lookupArrivals } from "@/lib/arrivals";
import { createTransitSignalProvider } from "@/signals";
import { midpoint } from "./geo";
import { getDefaultRioGraph } from "./gtfs";
import {
  type EvaluatedCandidate,
  type SearchProfile,
  evaluateCandidateSegments,
  findRouteForProfile,
} from "./search";
import type { AvoidedClosure, RoutingOptions, RoutingResult, TransitGraph } from "./types";

const DEFAULT_MAX_ACCESS_WALK_METERS = 850;
const DEFAULT_MAX_BOARDINGS = 3;
const MAX_SIGNAL_ITERATIONS = 4;
const DEFAULT_CATEGORY_ORDER: readonly RankCategory[] = ["fastest", "cheapest", "safest"];

function formatMinutes(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  return `${mins} min`;
}

function formatReais(cents: number): string {
  if (cents === 0) return "gratuita (a pé)";
  return `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;
}

function summarizeLines(segments: readonly RouteSegment[]): string {
  const lines: string[] = [];
  for (const seg of segments) {
    if (seg.mode === "walk") continue;
    const label = seg.mode === "bus" ? `ônibus ${seg.line}` : seg.line;
    if (lines[lines.length - 1] !== label) {
      lines.push(label);
    }
  }
  return lines.length > 0 ? lines.join(" + ") : "trajeto a pé";
}

function orderedCategories(preferences?: readonly RankCategory[]): RankCategory[] {
  const result: RankCategory[] = [];
  if (preferences) {
    for (const pref of preferences) {
      if (!result.includes(pref)) result.push(pref);
    }
  }
  for (const cat of DEFAULT_CATEGORY_ORDER) {
    if (!result.includes(cat)) result.push(cat);
  }
  return result;
}

function railBonus(c: EvaluatedCandidate): number {
  return c.modes.includes("metro") ? 0 : c.modes.includes("vlt") ? 1 : 2;
}

function compareForCategory(
  a: EvaluatedCandidate,
  b: EvaluatedCandidate,
  category: RankCategory,
): number {
  if (category === "fastest") {
    return (
      a.route.durationSeconds - b.route.durationSeconds ||
      a.route.fareCents - b.route.fareCents ||
      a.maxRiskScore - b.maxRiskScore
    );
  }

  if (category === "cheapest") {
    return (
      a.route.fareCents - b.route.fareCents ||
      a.route.durationSeconds - b.route.durationSeconds ||
      a.maxRiskScore - b.maxRiskScore
    );
  }

  // safest: lowest maximum risk score, then lowest weighted risk exposure, then rail preference, then time.
  return (
    a.maxRiskScore - b.maxRiskScore ||
    a.weightedRiskScore - b.weightedRiskScore ||
    railBonus(a) - railBonus(b) ||
    a.route.durationSeconds - b.route.durationSeconds
  );
}

function pickBestForCategory(
  candidates: readonly EvaluatedCandidate[],
  category: RankCategory,
): EvaluatedCandidate | undefined {
  if (candidates.length === 0) return undefined;
  return [...candidates].sort((a, b) => compareForCategory(a, b, category))[0];
}

function compactWarning(raw: string): string {
  return raw
    .replace(/\s*;\s*[íi]ndice gerado em [^.;]+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.+$/, "");
}

function buildReasons(
  winner: EvaluatedCandidate,
  category: RankCategory,
  allCandidates: readonly EvaluatedCandidate[],
  avoidedClosures: readonly AvoidedClosure[],
  signalSource: TransitSignalProvider["source"],
): string[] {
  const reasons: string[] = [];
  const lineSummary = summarizeLines(winner.route.segments);

  if (category === "fastest") {
    reasons.push(
      `Menor tempo total estimado (${formatMinutes(winner.route.durationSeconds)}) via ${lineSummary}.`,
    );
  } else if (category === "cheapest") {
    reasons.push(
      `Menor tarifa estimada (${formatReais(winner.route.fareCents)}) via ${lineSummary}.`,
    );
  } else {
    const riskNote =
      winner.maxRiskScore === 0
        ? "sem alertas de risco nos trechos"
        : // Sinal do stub é amostra: o passageiro precisa saber que o número é simulado.
          `menor exposição a risco (${Math.round(winner.maxRiskScore * 100)}%${signalSource === "stub" ? ", simulado" : ""})`;
    reasons.push(`Opção mais segura (${riskNote}) via ${lineSummary}.`);
  }

  const firstWait = winner.waits[0];
  if (firstWait?.source === "model") {
    reasons.push(
      `Próximo ${firstWait.line} passa em ${formatMinutes(firstWait.seconds)} em ${firstWait.stopName} (${ARRIVALS_LABEL}).`,
    );
  }

  // Highlight avoided closures that actually disrupted this route category.
  const closureReasonSet = new Set<string>();
  for (const closure of avoidedClosures) {
    for (const r of closure.reasons) {
      if (r.trim().length > 0) closureReasonSet.add(r);
    }
  }
  for (const closureReason of closureReasonSet) {
    reasons.push(`Desvia de interdição: ${closureReason}`);
  }

  // Highlight avoided high-risk alerts present on competing candidates.
  if (category === "safest") {
    const winnerWarnings = new Set(winner.warnings);
    const avoidedAlerts = new Set<string>();
    for (const other of allCandidates) {
      if (other.route.id === winner.route.id) continue;
      if (other.maxRiskScore > winner.maxRiskScore) {
        for (const w of other.warnings) {
          if (!winnerWarnings.has(w)) {
            const clean = compactWarning(w);
            if (clean) avoidedAlerts.add(clean);
          }
        }
      }
    }
    for (const alert of [...avoidedAlerts].slice(0, 2)) {
      reasons.push(`Evita: ${alert}`);
    }
  }

  // Surface any active non-blocking advisories on the chosen route itself.
  const cleanWarnings = [...new Set(winner.warnings.map(compactWarning).filter(Boolean))].slice(0, 2);
  const delaySuffix =
    winner.totalDelaySeconds >= 60 ? ` (+${formatMinutes(winner.totalDelaySeconds)} previstos)` : "";
  for (const [index, warning] of cleanWarnings.entries()) {
    reasons.push(`Atenção: ${warning}${index === 0 ? delaySuffix : ""}`);
  }

  return reasons;
}

function hasBlockedSegment(
  segments: readonly RouteSegment[],
  blockedIds: ReadonlySet<string>,
): boolean {
  return segments.some((seg) => blockedIds.has(seg.id));
}

/**
 * Plans up to 3 multi-criteria ranked routes (`fastest`, `cheapest`, `safest`)
 * and also returns metadata (`signalSource`, `avoidedClosures`) useful for the API & map UI.
 */
export async function planRoutesDetailed(
  request: RouteRequest,
  options: RoutingOptions = {},
): Promise<RoutingResult> {
  const graph: TransitGraph = options.graph ?? getDefaultRioGraph();
  const signalProvider = options.signalProvider ?? createTransitSignalProvider();
  const maxAccessWalkMeters = options.maxAccessWalkMeters ?? DEFAULT_MAX_ACCESS_WALK_METERS;
  const maxBoardings = options.maxBoardings ?? DEFAULT_MAX_BOARDINGS;
  const arrivals = options.arrivals ?? lookupArrivals;

  const knownSignals = new Map<string, TransitSignal>();
  const blockedIds = new Set<string>();
  const avoidedClosuresById = new Map<string, AvoidedClosure>();
  const candidatePool = new Map<string, RouteSegment[]>();
  const blockedCandidatePool = new Map<string, RouteSegment[]>();
  const blockedKeysByProfile: Record<SearchProfile, Set<string>> = {
    fastest: new Set(),
    cheapest: new Set(),
    safest: new Set(),
    alternative: new Set(),
  };

  for (let iteration = 0; iteration < MAX_SIGNAL_ITERATIONS; iteration++) {
    const baseParams = {
      graph,
      origin: request.origin,
      destination: request.destination,
      blockedIds,
      signals: knownSignals,
      maxAccessWalkMeters,
      maxBoardings,
      arrivals,
    };

    const fastestSegments = findRouteForProfile({ ...baseParams, profile: "fastest" });
    const cheapestSegments = findRouteForProfile({ ...baseParams, profile: "cheapest" });
    const safestSegments = findRouteForProfile({ ...baseParams, profile: "safest" });

    // Discover an alternative corridor by penalizing edges used by the primary fastest route.
    const penalizedEdgeIds = new Set<string>(
      (fastestSegments ?? []).filter((s) => s.mode !== "walk").map((s) => s.id),
    );
    const altSegments =
      penalizedEdgeIds.size > 0
        ? findRouteForProfile({
            ...baseParams,
            profile: "alternative",
            penalizedEdgeIds,
          })
        : undefined;

    const profileCandidates: ReadonlyArray<readonly [SearchProfile, RouteSegment[] | undefined]> = [
      ["fastest", fastestSegments],
      ["cheapest", cheapestSegments],
      ["safest", safestSegments],
      ["alternative", altSegments],
    ];
    const roundCandidates = profileCandidates.flatMap(([, segs]) =>
      segs !== undefined && segs.length > 0 ? [segs] : [],
    );

    if (roundCandidates.length === 0) {
      break;
    }

    // Batch-query only segments we haven't queried yet (keeps remote HTTP calls fast & minimal).
    const unqueriedById = new Map<string, RouteSegment>();
    for (const segs of roundCandidates) {
      for (const seg of segs) {
        if (!knownSignals.has(seg.id) && !unqueriedById.has(seg.id)) {
          unqueriedById.set(seg.id, seg);
        }
      }
    }

    let discoveredBlocked = false;
    let discoveredImpactSignal = false;

    if (unqueriedById.size > 0) {
      const batch = [...unqueriedById.values()];
      const fetched = await signalProvider.getSignals(batch, request.departAt);

      for (const seg of batch) {
        const signal = fetched.get(seg.id) ?? { blocked: false, reasons: [] };
        knownSignals.set(seg.id, signal);

        if (signal.blocked) {
          discoveredBlocked = true;
          blockedIds.add(seg.id);
          if (!avoidedClosuresById.has(seg.id)) {
            avoidedClosuresById.set(seg.id, {
              segmentId: seg.id,
              location: midpoint(seg.geometry),
              reasons: signal.reasons,
            });
          }
        } else if ((signal.riskScore ?? 0) > 0 || (signal.delaySeconds ?? 0) > 0) {
          discoveredImpactSignal = true;
        }
      }
    }

    for (const [profile, segs] of profileCandidates) {
      if (!segs || segs.length === 0) continue;
      const key = segs.map((s) => s.id).join("|");
      if (hasBlockedSegment(segs, blockedIds)) {
        blockedKeysByProfile[profile].add(key);
        if (!blockedCandidatePool.has(key)) {
          blockedCandidatePool.set(key, segs);
        }
      } else if (!candidatePool.has(key)) {
        candidatePool.set(key, segs);
      }
    }

    // Re-run if we hit a newly discovered closure or newly discovered risk/delay signal.
    if (!discoveredBlocked && !discoveredImpactSignal) {
      break;
    }
  }

  // Keep only candidates free of blocked segments and evaluate exact duration, fare, and risk.
  const evaluated: EvaluatedCandidate[] = [];
  for (const segs of candidatePool.values()) {
    if (hasBlockedSegment(segs, blockedIds)) continue;
    evaluated.push(evaluateCandidateSegments(segs, knownSignals, graph, arrivals));
  }

  const avoidedClosures = [...avoidedClosuresById.values()];
  if (evaluated.length === 0) {
    return {
      routes: [],
      signalSource: signalProvider.source,
      avoidedClosures,
    };
  }

  const evaluatedBlocked: ReadonlyArray<{
    readonly key: string;
    readonly candidate: EvaluatedCandidate;
    readonly closures: readonly AvoidedClosure[];
  }> = [...blockedCandidatePool.entries()].map(([key, segs]) => {
    const closures: AvoidedClosure[] = [];
    for (const seg of segs) {
      const closure = avoidedClosuresById.get(seg.id);
      if (closure) closures.push(closure);
    }
    return {
      key,
      candidate: evaluateCandidateSegments(segs, knownSignals, graph, arrivals),
      closures,
    };
  });

  const categories = orderedCategories(request.preferences);
  const routes: RankedRoute[] = [];

  for (const category of categories) {
    const winner = pickBestForCategory(evaluated, category);
    if (!winner) continue;

    // Only attribute closures from blocked candidates that would have won (or tied as disrupted) for this category.
    const categoryClosuresById = new Map<string, AvoidedClosure>();
    for (const blocked of evaluatedBlocked) {
      const cmp = compareForCategory(blocked.candidate, winner, category);
      if (cmp < 0 || (cmp === 0 && blockedKeysByProfile[category].has(blocked.key))) {
        for (const closure of blocked.closures) {
          if (!categoryClosuresById.has(closure.segmentId)) {
            categoryClosuresById.set(closure.segmentId, closure);
          }
        }
      }
    }

    routes.push({
      ...winner.route,
      category,
      reasons: buildReasons(
        winner,
        category,
        evaluated,
        [...categoryClosuresById.values()],
        signalProvider.source,
      ),
    });
  }

  return {
    routes,
    signalSource: signalProvider.source,
    avoidedClosures,
  };
}

/**
 * Primary routing entrypoint: returns up to 3 RankedRoutes (`fastest`, `cheapest`, `safest`).
 * If the same route wins multiple categories, it is returned once per category with the same `id`.
 */
export async function planRoutes(
  request: RouteRequest,
  options: RoutingOptions = {},
): Promise<RankedRoute[]> {
  const result = await planRoutesDetailed(request, options);
  return result.routes;
}

export function createRoutingEngine(defaultOptions: RoutingOptions = {}) {
  return {
    planRoutes: (request: RouteRequest, override?: RoutingOptions) =>
      planRoutes(request, { ...defaultOptions, ...override }),
    planRoutesDetailed: (request: RouteRequest, override?: RoutingOptions) =>
      planRoutesDetailed(request, { ...defaultOptions, ...override }),
  };
}
