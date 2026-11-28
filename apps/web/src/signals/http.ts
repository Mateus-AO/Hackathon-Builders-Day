import type { TransitSignal, TransitSignalProvider } from "@/domain/types";
import { isRecord } from "./guards";

/** Folga abaixo do 1,5 s que `getSignals` promete, para o resto da composição caber. */
const TIMEOUT_MS = 1300;

const isOptionalNumberIn = (value: unknown, min: number, max: number): value is number | undefined =>
  value === undefined || (typeof value === "number" && value >= min && value <= max);

function parseSignal(value: unknown, segmentId: string): TransitSignal {
  if (isRecord(value)) {
    const { blocked, reasons } = value;
    // `null` vale como ausente: é o que muitos serializadores mandam.
    const riskScore = value.riskScore ?? undefined;
    const delaySeconds = value.delaySeconds ?? undefined;
    if (
      typeof blocked === "boolean" &&
      Array.isArray(reasons) &&
      reasons.every((reason) => typeof reason === "string") &&
      isOptionalNumberIn(riskScore, 0, 1) &&
      isOptionalNumberIn(delaySeconds, 0, Number.MAX_VALUE)
    ) {
      return {
        blocked,
        reasons,
        ...(riskScore !== undefined && { riskScore }),
        ...(delaySeconds !== undefined && { delaySeconds }),
      };
    }
  }
  throw new Error(`TransitSignal inválido para o trecho ${segmentId}`);
}

/**
 * Cliente do serviço de sinais. Contrato:
 * `POST url` com `{ at, segments: RouteSegment[] }` e resposta
 * `{ signals: { [segmentId]: TransitSignal } }`; trechos omitidos estão livres.
 */
export function createHttpTransitSignalProvider(url: string): TransitSignalProvider {
  return {
    source: "remote",
    async getSignals(segments, at) {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ at, segments }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`Serviço de TransitSignal respondeu ${response.status}`);

      const body: unknown = await response.json();
      if (!isRecord(body) || !isRecord(body.signals)) {
        throw new Error("Resposta sem o objeto `signals` de TransitSignal");
      }
      const signals = body.signals;

      return new Map(
        segments.map(({ id }) => [
          id,
          Object.hasOwn(signals, id) ? parseSignal(signals[id], id) : { blocked: false, reasons: [] },
        ]),
      );
    },
  };
}
