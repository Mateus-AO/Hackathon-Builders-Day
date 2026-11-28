import type { Closure, NewClosure, RouteSegment, TransitSignal } from "@/domain/types";
import { distanceToPathMeters } from "./geo";

function touchesStop(segment: RouteSegment, stopIds: readonly string[]): boolean {
  return [segment.from.stopId, segment.to.stopId].some((id) => id !== undefined && stopIds.includes(id));
}

/** Vale de `startsAt` (inclusive) até `endsAt` (exclusive); `at` em ISO 8601 com fuso. */
function isActiveAt(closure: Closure, at: string): boolean {
  const time = Date.parse(at);
  const startsBefore = closure.startsAt === undefined || Date.parse(closure.startsAt) <= time;
  const endsAfter = closure.endsAt === undefined || time < Date.parse(closure.endsAt);
  return startsBefore && endsAfter;
}

/** Sinal de bloqueio da interdição para o trecho em `at`, ou `undefined` se ela não o afeta. */
export function closureSignal(closure: Closure, segment: RouteSegment, at: string): TransitSignal | undefined {
  if (!closure.modes.includes(segment.mode) || !isActiveAt(closure, at)) return undefined;
  const hitsZone =
    closure.zone !== undefined &&
    distanceToPathMeters(closure.zone.center, segment.geometry) <= closure.zone.radiusMeters;
  const hitsStop = closure.stopIds !== undefined && touchesStop(segment, closure.stopIds);
  return hitsZone || hitsStop ? { blocked: true, reasons: [closure.reason] } : undefined;
}

/** Dá `id` e `createdAt` a uma interdição recém-aprovada. */
export function createClosure(input: NewClosure): Closure {
  return { ...input, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
}
