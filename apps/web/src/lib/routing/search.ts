import type {
  CandidateRoute,
  Place,
  RankCategory,
  RouteSegment,
  TransitMode,
  TransitSignal,
  WalkSegment,
} from "@/domain/types";
import type { ArrivalLookup } from "@/lib/arrivals";
import { distanceMeters, walkDurationSeconds } from "./geo";
import type { GraphEdge, NearbyStop, TransitGraph, VehicleGraphEdge } from "./types";

const MAX_TRANSIT_SPEED_MPS = 25; // Admissible A* upper bound (~90 km/h)
const DIRECT_WALK_MAX_METERS = 1_600;
const MIN_ACCESS_WALK_METERS = 15;
const MAX_POPPED_STATES = 60_000;
const TRANSFER_PENALTY_SECONDS = 120;

export type SearchProfile = RankCategory | "alternative";

export type SearchParams = {
  readonly graph: TransitGraph;
  readonly origin: Place;
  readonly destination: Place;
  readonly profile: SearchProfile;
  readonly blockedIds: ReadonlySet<string>;
  readonly signals: ReadonlyMap<string, TransitSignal>;
  readonly penalizedEdgeIds?: ReadonlySet<string>;
  readonly maxAccessWalkMeters: number;
  readonly maxBoardings: number;
  readonly arrivals: ArrivalLookup;
};

/** Espera num embarque: `model` veio da previsão de chegada, `schedule` é meio intervalo do GTFS. */
export type BoardingWait = {
  readonly line: string;
  readonly stopName: string;
  readonly seconds: number;
  readonly source: "model" | "schedule";
};

export type EvaluatedCandidate = {
  readonly route: CandidateRoute;
  readonly maxRiskScore: number;
  readonly weightedRiskScore: number;
  readonly totalDelaySeconds: number;
  readonly boardings: number;
  readonly modes: readonly TransitMode[];
  readonly warnings: readonly string[];
  readonly waits: readonly BoardingWait[];
};

class MinHeap<T> {
  private readonly items: Array<{ priority: number; value: T }> = [];

  get size(): number {
    return this.items.length;
  }

  push(priority: number, value: T): void {
    const items = this.items;
    items.push({ priority, value });
    let idx = items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (items[parent]!.priority <= items[idx]!.priority) break;
      const tmp = items[parent]!;
      items[parent] = items[idx]!;
      items[idx] = tmp;
      idx = parent;
    }
  }

  pop(): T | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0]!.value;
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let idx = 0;
      const len = items.length;
      while (true) {
        const left = (idx << 1) + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < len && items[left]!.priority < items[smallest]!.priority) {
          smallest = left;
        }
        if (right < len && items[right]!.priority < items[smallest]!.priority) {
          smallest = right;
        }
        if (smallest === idx) break;
        const tmp = items[idx]!;
        items[idx] = items[smallest]!;
        items[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  }
}

type SearchState = {
  readonly key: string;
  readonly stopIdx: number;
  readonly activePatternId: string | undefined;
  readonly activeMode: TransitMode | undefined;
  readonly boardings: number;
  readonly regularBusBoardings: number;
  readonly paidMetro: boolean;
  readonly paidVlt: boolean;
  readonly gCost: number;
  /** Tempo real desde a partida (sem penalidades de perfil), para casar com a previsão de chegada. */
  readonly elapsedSeconds: number;
  readonly prev: SearchState | undefined;
  readonly edge: GraphEdge | undefined;
};

/**
 * Espera até o próximo veículo da linha que chega à parada depois de `elapsedSeconds`.
 * Sem previsão do modelo para esse instante, vale meio intervalo do GTFS, sem teto:
 * ônibus que demora a passar tem de pesar no tempo total.
 */
export function boardingWait(
  edge: VehicleGraphEdge,
  elapsedSeconds: number,
  arrivals: ArrivalLookup,
): BoardingWait {
  const base = { line: edge.line, stopName: edge.segment.from.name };
  const next = arrivals(edge.segment.from.stopId, edge.line)?.find((s) => s >= elapsedSeconds);
  return next === undefined
    ? { ...base, seconds: Math.round(edge.headwaySeconds / 2), source: "schedule" }
    : { ...base, seconds: Math.round(next - elapsedSeconds), source: "model" };
}

function incrementalFareCents(
  edge: VehicleGraphEdge,
  state: { regularBusBoardings: number; paidMetro: boolean; paidVlt: boolean },
): {
  deltaFareCents: number;
  nextRegularBusBoardings: number;
  nextPaidMetro: boolean;
  nextPaidVlt: boolean;
} {
  if (edge.mode === "metro") {
    return {
      deltaFareCents: state.paidMetro ? 0 : edge.fareCents,
      nextRegularBusBoardings: state.regularBusBoardings,
      nextPaidMetro: true,
      nextPaidVlt: state.paidVlt,
    };
  }
  if (edge.mode === "vlt") {
    return {
      deltaFareCents: state.paidVlt ? 0 : edge.fareCents,
      nextRegularBusBoardings: state.regularBusBoardings,
      nextPaidMetro: state.paidMetro,
      nextPaidVlt: true,
    };
  }
  // Bus: Bilhete Único Carioca (BUC) integrates up to 2 regular bus legs (<= R$ 5,00) for one fare.
  if (edge.fareCents <= 500) {
    const nextBusCount = state.regularBusBoardings + 1;
    const needsNewFare = state.regularBusBoardings % 2 === 0;
    return {
      deltaFareCents: needsNewFare ? edge.fareCents : 0,
      nextRegularBusBoardings: nextBusCount,
      nextPaidMetro: state.paidMetro,
      nextPaidVlt: state.paidVlt,
    };
  }
  // Executive bus: no BUC integration.
  return {
    deltaFareCents: edge.fareCents,
    nextRegularBusBoardings: state.regularBusBoardings,
    nextPaidMetro: state.paidMetro,
    nextPaidVlt: state.paidVlt,
  };
}

function modeSafetyBias(mode: TransitMode | "walk", riskScore: number | undefined): number {
  if (riskScore !== undefined) {
    return riskScore * 3_600;
  }
  // Mild preference for grade-separated rail when risk is unknown.
  if (mode === "metro") return 0;
  if (mode === "vlt") return 15;
  if (mode === "walk") return 30;
  return 45;
}

function makeWalkSegment(
  id: string,
  from: WalkSegment["from"],
  to: WalkSegment["to"],
  meters: number,
): WalkSegment {
  return {
    id,
    mode: "walk",
    from,
    to,
    geometry: [from.location, to.location],
    durationSeconds: walkDurationSeconds(meters),
  };
}

/**
 * Deterministic short FNV-1a route identifier derived from the ordered segment IDs.
 */
export function buildRouteId(segments: readonly RouteSegment[]): string {
  let hash = 0x811c9dc5;
  for (const seg of segments) {
    for (let i = 0; i < seg.id.length; i++) {
      hash ^= seg.id.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0x7c;
    hash = Math.imul(hash, 0x01000193);
  }
  return `route-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * Computes exact travel time (including boarding waits and signal delays),
 * Rio fare rules (including BUC bus integration), and safety/risk metrics.
 */
export function evaluateCandidateSegments(
  segments: readonly RouteSegment[],
  signals: ReadonlyMap<string, TransitSignal>,
  graph: TransitGraph,
  arrivals: ArrivalLookup,
): EvaluatedCandidate {
  let durationSeconds = 0;
  let totalDelaySeconds = 0;
  let fareCents = 0;
  let maxRiskScore = 0;
  let weightedRiskScore = 0;
  let boardings = 0;
  let regularBusBoardings = 0;
  let paidMetro = false;
  let paidVlt = false;
  let currentPatternId: string | undefined;

  const modesSet = new Set<TransitMode>();
  const warningsSet = new Set<string>();
  const waits: BoardingWait[] = [];

  for (const seg of segments) {
    const signal = signals.get(seg.id);
    const delay = signal?.delaySeconds ?? 0;
    const reachedAt = durationSeconds;
    durationSeconds += seg.durationSeconds + delay;
    totalDelaySeconds += delay;

    if (signal?.riskScore !== undefined) {
      maxRiskScore = Math.max(maxRiskScore, signal.riskScore);
      weightedRiskScore += signal.riskScore * (seg.durationSeconds + delay);
    }
    if (signal && !signal.blocked) {
      for (const reason of signal.reasons) {
        warningsSet.add(reason);
      }
    }

    if (seg.mode === "walk") {
      currentPatternId = undefined;
      continue;
    }

    modesSet.add(seg.mode);
    const edge = graph.edgeById.get(seg.id);
    if (edge?.kind === "vehicle") {
      if (edge.patternId !== currentPatternId) {
        currentPatternId = edge.patternId;
        boardings++;
        const wait = boardingWait(edge, reachedAt, arrivals);
        waits.push(wait);
        durationSeconds += wait.seconds;
        const fareUpdate = incrementalFareCents(edge, {
          regularBusBoardings,
          paidMetro,
          paidVlt,
        });
        fareCents += fareUpdate.deltaFareCents;
        regularBusBoardings = fareUpdate.nextRegularBusBoardings;
        paidMetro = fareUpdate.nextPaidMetro;
        paidVlt = fareUpdate.nextPaidVlt;
      }
    } else {
      // Fallback if segment did not originate from graph.edgeById
      const fallbackKey = `${seg.mode}:${seg.line}`;
      if (fallbackKey !== currentPatternId) {
        currentPatternId = fallbackKey;
        boardings++;
        fareCents += seg.mode === "metro" ? 750 : seg.mode === "vlt" ? 470 : 500;
      }
    }
  }

  return {
    route: {
      id: buildRouteId(segments),
      segments: [...segments],
      durationSeconds: Math.round(durationSeconds),
      fareCents,
    },
    maxRiskScore,
    weightedRiskScore,
    totalDelaySeconds: Math.round(totalDelaySeconds),
    boardings,
    modes: [...modesSet],
    warnings: [...warningsSet],
    waits,
  };
}

function findAccessStops(graph: TransitGraph, place: Place, maxMeters: number): NearbyStop[] {
  const initial = graph.spatialIndex.findNearby(place.location, maxMeters, 14);
  if (initial.length > 0) return initial;
  // Widen search gracefully if origin/destination is slightly outside dense stop coverage.
  return graph.spatialIndex.findNearby(place.location, maxMeters * 2.5, 10);
}

/**
 * Runs goal-directed multi-criteria A* search over the in-memory TransitGraph.
 */
export function findRouteForProfile(params: SearchParams): RouteSegment[] | undefined {
  const {
    graph,
    origin,
    destination,
    profile,
    blockedIds,
    signals,
    penalizedEdgeIds,
    maxAccessWalkMeters,
    maxBoardings,
    arrivals,
  } = params;

  const directDist = distanceMeters(origin.location, destination.location);
  const directWalkId = "walk:origin->destination";
  let bestDirectWalk: { cost: number; segments: RouteSegment[] } | undefined;

  if (directDist <= DIRECT_WALK_MAX_METERS && !blockedIds.has(directWalkId)) {
    const walkSeg = makeWalkSegment(
      directWalkId,
      { location: origin.location, ...(origin.name && { name: origin.name }) },
      { location: destination.location, ...(destination.name && { name: destination.name }) },
      directDist,
    );
    const sig = signals.get(directWalkId);
    const delay = sig?.delaySeconds ?? 0;
    const walkCost =
      walkSeg.durationSeconds +
      delay +
      (profile === "safest" ? modeSafetyBias("walk", sig?.riskScore) : 0);
    bestDirectWalk = { cost: walkCost, segments: [walkSeg] };
  }

  const originStops = findAccessStops(graph, origin, maxAccessWalkMeters);
  const destStops = findAccessStops(graph, destination, maxAccessWalkMeters);
  if (originStops.length === 0 || destStops.length === 0) {
    return bestDirectWalk?.segments;
  }

  const destStopMap = new Map<number, NearbyStop>(destStops.map((d) => [d.stopIdx, d]));

  const heap = new MinHeap<SearchState>();
  const bestCostByKey = new Map<string, number>();

  const heuristic = (stopIdx: number): number => {
    const stop = graph.stops[stopIdx];
    if (!stop) return 0;
    return distanceMeters(stop.location, destination.location) / MAX_TRANSIT_SPEED_MPS;
  };

  for (const access of originStops) {
    const walkId = `walk:origin->${access.stop.stopId}`;
    if (blockedIds.has(walkId)) continue;
    const sig = signals.get(walkId);
    const walkSec =
      access.distanceMeters < MIN_ACCESS_WALK_METERS
        ? 0
        : walkDurationSeconds(access.distanceMeters) + (sig?.delaySeconds ?? 0);
    const riskAdd = profile === "safest" ? modeSafetyBias("walk", sig?.riskScore) : 0;
    const gCost = walkSec + riskAdd;
    const key = `${access.stopIdx}||0`;
    if (gCost < (bestCostByKey.get(key) ?? Infinity)) {
      bestCostByKey.set(key, gCost);
      heap.push(gCost + heuristic(access.stopIdx), {
        key,
        stopIdx: access.stopIdx,
        activePatternId: undefined,
        activeMode: undefined,
        boardings: 0,
        regularBusBoardings: 0,
        paidMetro: false,
        paidVlt: false,
        gCost,
        elapsedSeconds: walkSec,
        prev: undefined,
        edge: undefined,
      });
    }
  }

  const originStopByIdx = new Map<number, NearbyStop>(originStops.map((o) => [o.stopIdx, o]));

  let bestGoalCost = bestDirectWalk ? bestDirectWalk.cost : Infinity;
  let bestGoalState: SearchState | undefined;
  let bestGoalEgress: NearbyStop | undefined;
  let popped = 0;

  while (heap.size > 0 && popped < MAX_POPPED_STATES) {
    const current = heap.pop()!;
    popped++;

    const recorded = bestCostByKey.get(current.key);
    if (recorded !== undefined && current.gCost > recorded) continue;
    if (current.gCost >= bestGoalCost) break;

    const egress = destStopMap.get(current.stopIdx);
    if (egress) {
      const egressWalkId = `walk:${egress.stop.stopId}->destination`;
      if (!blockedIds.has(egressWalkId)) {
        const sig = signals.get(egressWalkId);
        const walkSec =
          egress.distanceMeters < MIN_ACCESS_WALK_METERS
            ? 0
            : walkDurationSeconds(egress.distanceMeters) + (sig?.delaySeconds ?? 0);
        const riskAdd = profile === "safest" ? modeSafetyBias("walk", sig?.riskScore) : 0;
        const totalGoalCost = current.gCost + walkSec + riskAdd;
        if (totalGoalCost < bestGoalCost) {
          bestGoalCost = totalGoalCost;
          bestGoalState = current;
          bestGoalEgress = egress;
        }
      }
    }

    const outgoing = graph.edgesByStop[current.stopIdx];
    if (!outgoing) continue;

    for (const edge of outgoing) {
      if (blockedIds.has(edge.id)) continue;

      const sig = signals.get(edge.id);
      const delay = sig?.delaySeconds ?? 0;
      const baseTime = edge.durationSeconds + delay;
      const diversityMultiplier =
        profile === "alternative" && penalizedEdgeIds?.has(edge.id) ? 2.4 : 1;

      if (edge.kind === "walk") {
        // Avoid two consecutive walking transfer edges.
        if (current.edge?.kind === "walk") continue;
        // Slight walking penalty so routes prefer riding over unnecessary walking transfers.
        const walkCost = baseTime * 1.25 * diversityMultiplier;
        const riskAdd = profile === "safest" ? modeSafetyBias("walk", sig?.riskScore) : 0;
        const nextG = current.gCost + walkCost + riskAdd;
        if (nextG >= bestGoalCost) continue;

        const nextKey = `${edge.toIdx}||${current.boardings}`;
        if (nextG < (bestCostByKey.get(nextKey) ?? Infinity)) {
          bestCostByKey.set(nextKey, nextG);
          heap.push(nextG + heuristic(edge.toIdx), {
            key: nextKey,
            stopIdx: edge.toIdx,
            activePatternId: undefined,
            activeMode: undefined,
            boardings: current.boardings,
            regularBusBoardings: current.regularBusBoardings,
            paidMetro: current.paidMetro,
            paidVlt: current.paidVlt,
            gCost: nextG,
            elapsedSeconds: current.elapsedSeconds + baseTime,
            prev: current,
            edge,
          });
        }
        continue;
      }

      const isSamePattern = current.activePatternId === edge.patternId;
      const nextBoardings = isSamePattern ? current.boardings : current.boardings + 1;
      if (nextBoardings > maxBoardings) continue;

      let deltaFareCents = 0;
      let nextRegularBusBoardings = current.regularBusBoardings;
      let nextPaidMetro = current.paidMetro;
      let nextPaidVlt = current.paidVlt;
      let boardingCost = 0;
      let waitSeconds = 0;

      if (!isSamePattern) {
        waitSeconds = boardingWait(edge, current.elapsedSeconds, arrivals).seconds;
        boardingCost = waitSeconds + (current.boardings > 0 ? TRANSFER_PENALTY_SECONDS : 0);
        const fareUpdate = incrementalFareCents(edge, current);
        deltaFareCents = fareUpdate.deltaFareCents;
        nextRegularBusBoardings = fareUpdate.nextRegularBusBoardings;
        nextPaidMetro = fareUpdate.nextPaidMetro;
        nextPaidVlt = fareUpdate.nextPaidVlt;
      }

      let edgeCost = (baseTime + boardingCost) * diversityMultiplier;
      if (profile === "cheapest") {
        // 1 cent = 12 seconds equivalent => R$ 2,50 fare difference (~3000s) strongly prefers cheaper fare.
        edgeCost += deltaFareCents * 12;
      } else if (profile === "safest") {
        edgeCost += modeSafetyBias(edge.mode, sig?.riskScore);
      }

      const nextG = current.gCost + edgeCost;
      if (nextG >= bestGoalCost) continue;

      const nextKey = `${edge.toIdx}|${edge.patternId}|${nextBoardings}`;
      if (nextG < (bestCostByKey.get(nextKey) ?? Infinity)) {
        bestCostByKey.set(nextKey, nextG);
        heap.push(nextG + heuristic(edge.toIdx), {
          key: nextKey,
          stopIdx: edge.toIdx,
          activePatternId: edge.patternId,
          activeMode: edge.mode,
          boardings: nextBoardings,
          regularBusBoardings: nextRegularBusBoardings,
          paidMetro: nextPaidMetro,
          paidVlt: nextPaidVlt,
          gCost: nextG,
          elapsedSeconds: current.elapsedSeconds + waitSeconds + baseTime,
          prev: current,
          edge,
        });
      }
    }
  }

  if (!bestGoalState || !bestGoalEgress) {
    return bestDirectWalk?.segments;
  }

  // Reconstruct ordered segments from origin -> first stop -> ... -> last stop -> destination.
  const graphSegments: RouteSegment[] = [];
  let cursor: SearchState | undefined = bestGoalState;
  let startStopIdx = bestGoalState.stopIdx;
  while (cursor) {
    startStopIdx = cursor.stopIdx;
    if (cursor.edge) {
      graphSegments.push(cursor.edge.segment);
    }
    cursor = cursor.prev;
  }
  graphSegments.reverse();

  const result: RouteSegment[] = [];
  const startAccess = originStopByIdx.get(startStopIdx);
  if (startAccess && startAccess.distanceMeters >= MIN_ACCESS_WALK_METERS) {
    result.push(
      makeWalkSegment(
        `walk:origin->${startAccess.stop.stopId}`,
        { location: origin.location, ...(origin.name && { name: origin.name }) },
        {
          location: startAccess.stop.location,
          name: startAccess.stop.name,
          stopId: startAccess.stop.stopId,
        },
        startAccess.distanceMeters,
      ),
    );
  }

  result.push(...graphSegments);

  if (bestGoalEgress.distanceMeters >= MIN_ACCESS_WALK_METERS) {
    result.push(
      makeWalkSegment(
        `walk:${bestGoalEgress.stop.stopId}->destination`,
        {
          location: bestGoalEgress.stop.location,
          name: bestGoalEgress.stop.name,
          stopId: bestGoalEgress.stop.stopId,
        },
        { location: destination.location, ...(destination.name && { name: destination.name }) },
        bestGoalEgress.distanceMeters,
      ),
    );
  }

  return result.length > 0 ? result : bestDirectWalk?.segments;
}
