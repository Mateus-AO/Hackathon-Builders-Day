import type { ClosureKind, ClosureZone, NewClosure, SegmentMode } from "@/domain/types";

/** Pedido de interdição fora do contrato `NewClosure`. */
export class ClosureValidationError extends Error {
  override name = "ClosureValidationError";
}

const KINDS: readonly ClosureKind[] = ["planned", "operator"];
const MODES: readonly SegmentMode[] = ["bus", "metro", "vlt", "walk"];
const MAX_REASON_LENGTH = 200;
const MAX_RADIUS_METERS = 5000;

const fail = (message: string): never => {
  throw new ClosureValidationError(message);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

const isFiniteIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

function parseZone(value: unknown): ClosureZone {
  if (!isRecord(value) || !isRecord(value.center)) return fail("`zone` precisa de `center` e `radiusMeters`");
  const { lat, lng } = value.center;
  if (!isFiniteIn(lat, -90, 90) || !isFiniteIn(lng, -180, 180)) {
    return fail("`zone.center` precisa de `lat` entre -90 e 90 e `lng` entre -180 e 180");
  }
  const { radiusMeters } = value;
  if (!isFiniteIn(radiusMeters, 0, MAX_RADIUS_METERS) || radiusMeters === 0) {
    return fail(`\`zone.radiusMeters\` precisa ser maior que 0 e no máximo ${MAX_RADIUS_METERS}`);
  }
  return { center: { lat, lng }, radiusMeters };
}

function parseOptionalTime(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    return fail(`\`${field}\` precisa ser data ISO 8601 com fuso`);
  }
  return value;
}

function parseOptionalText(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  return isNonEmptyString(value) ? value.trim() : fail(`\`${field}\` precisa ser texto não vazio`);
}

/** Valida o corpo enviado pelo Gestor Público. Campos desconhecidos são descartados. */
export function parseNewClosure(input: unknown): NewClosure {
  if (!isRecord(input)) return fail("A interdição precisa ser um objeto JSON");

  const { kind, reason, modes } = input;
  if (!KINDS.includes(kind as ClosureKind)) return fail("`kind` precisa ser `planned` ou `operator`");
  if (!isNonEmptyString(reason) || reason.trim().length > MAX_REASON_LENGTH) {
    return fail(`\`reason\` precisa ser texto não vazio de até ${MAX_REASON_LENGTH} caracteres`);
  }
  if (!Array.isArray(modes) || modes.length === 0 || !modes.every((mode) => MODES.includes(mode))) {
    return fail("`modes` precisa listar ao menos um de bus, metro, vlt, walk");
  }

  const zone = input.zone === undefined ? undefined : parseZone(input.zone);
  const { stopIds } = input;
  if (stopIds !== undefined && (!Array.isArray(stopIds) || stopIds.length === 0 || !stopIds.every(isNonEmptyString))) {
    return fail("`stopIds` precisa ser lista não vazia de IDs de parada");
  }
  if (zone === undefined && stopIds === undefined) return fail("A interdição precisa de `zone` ou `stopIds`");

  const startsAt = parseOptionalTime(input.startsAt, "startsAt");
  const endsAt = parseOptionalTime(input.endsAt, "endsAt");
  if (startsAt !== undefined && endsAt !== undefined && Date.parse(endsAt) <= Date.parse(startsAt)) {
    return fail("`endsAt` precisa ser depois de `startsAt`");
  }
  const eventId = parseOptionalText(input.eventId, "eventId");
  const approvedBy = parseOptionalText(input.approvedBy, "approvedBy");

  return {
    kind: kind as ClosureKind,
    reason: reason.trim(),
    modes: [...new Set(modes as SegmentMode[])],
    ...(zone && { zone }),
    ...(stopIds && { stopIds: [...new Set(stopIds as string[])] }),
    ...(startsAt && { startsAt }),
    ...(endsAt && { endsAt }),
    ...(eventId && { eventId }),
    ...(approvedBy && { approvedBy }),
  };
}
