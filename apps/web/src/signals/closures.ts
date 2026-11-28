import type { Closure, NewClosure, RouteSegment, TransitSignal } from "@/domain/types";
import { distanceToPathMeters } from "./geo";

function touchesStop(segment: RouteSegment, stopIds: readonly string[]): boolean {
  return [segment.from.stopId, segment.to.stopId].some((id) => id !== undefined && stopIds.includes(id));
}

/** Vale de `startsAt` (inclusive) até `endsAt` (exclusive); `at` em ISO 8601 com fuso. */
export function isActiveAt(closure: Closure, at: string): boolean {
  const time = Date.parse(at);
  if (Number.isNaN(time)) return false;
  if (closure.startsAt !== undefined) {
    const start = Date.parse(closure.startsAt);
    if (Number.isNaN(start) || time < start) return false;
  }
  if (closure.endsAt !== undefined) {
    const end = Date.parse(closure.endsAt);
    if (Number.isNaN(end) || time >= end) return false;
  }
  return true;
}

/** `true` quando a interdição tem `endsAt` igual ou anterior a `at`. */
export function isExpiredAt(closure: Closure, at: string): boolean {
  if (closure.endsAt === undefined) return false;
  const time = Date.parse(at);
  const end = Date.parse(closure.endsAt);
  if (Number.isNaN(time) || Number.isNaN(end)) return false;
  return end <= time;
}

/** Mantém interdições ativas ou agendadas, descartando as que já expiraram em `at`. */
export function filterActiveOrUpcoming(
  closures: readonly Closure[],
  at: string = new Date().toISOString(),
): Closure[] {
  return closures.filter((closure) => !isExpiredAt(closure, at));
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
