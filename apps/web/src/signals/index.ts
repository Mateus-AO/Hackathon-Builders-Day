import type { RouteSegment, TransitSignal, TransitSignalProvider } from "@/domain/types";
import { getClosureStore, type ClosureStore } from "./closure-store";
import { closureSignal } from "./closures";
import { CLEAR_SIGNAL, combineSignals } from "./combine";
import { createHttpTransitSignalProvider } from "./http";
import { RIO_SAMPLE_ZONES } from "./samples";
import { createStubTransitSignalProvider } from "./stub";

export { createMemoryClosureStore, getClosureStore, type ClosureStore } from "./closure-store";
export { filterActiveOrUpcoming, isActiveAt, isExpiredAt } from "./closures";
export { ClosureValidationError, parseNewClosure } from "./parse-closure";
export { createStubTransitSignalProvider, type SampleZone } from "./stub";

/** Vai nos trechos de ônibus quando o modelo de chegada não responde. */
export const MODEL_UNAVAILABLE_REASON = "Previsão de atraso indisponível agora; tempo sem atraso previsto";

/**
 * Sinais do modelo de chegada. Se ele falhar, a rota segue com as interdições:
 * perde só os atrasos e avisa nos trechos de ônibus.
 */
async function modelSignals(
  model: TransitSignalProvider,
  segments: readonly RouteSegment[],
  at: string,
): Promise<ReadonlyMap<string, TransitSignal>> {
  try {
    return await model.getSignals(segments, at);
  } catch (error) {
    console.warn("Modelo de chegada indisponível; seguindo só com interdições", error);
    const unavailable: TransitSignal = { blocked: false, reasons: [MODEL_UNAVAILABLE_REASON] };
    return new Map(segments.flatMap((segment) => (segment.mode === "bus" ? [[segment.id, unavailable]] : [])));
  }
}

/**
 * Ponto de entrada do roteamento: as interdições de `closures` somadas ao serviço
 * remoto, se `TRANSIT_SIGNAL_URL` estiver definida, ou às amostras. Só no servidor,
 * porque lê variável de ambiente.
 */
export function createTransitSignalProvider(
  env: Record<string, string | undefined> = process.env,
  closures: ClosureStore = getClosureStore(env),
): TransitSignalProvider {
  const url = env.TRANSIT_SIGNAL_URL?.trim();
  const base = url ? createHttpTransitSignalProvider(url) : createStubTransitSignalProvider(RIO_SAMPLE_ZONES);
  return {
    source: base.source,
    async getSignals(segments, at) {
      // Interdição é o que garante a segurança da rota: se o store falhar, rejeita.
      const [active, baseSignals] = await Promise.all([closures.list(), modelSignals(base, segments, at)]);
      return new Map(
        segments.map((segment) => [
          segment.id,
          combineSignals([
            ...active.flatMap((closure) => closureSignal(closure, segment, at) ?? []),
            baseSignals.get(segment.id) ?? CLEAR_SIGNAL,
          ]),
        ]),
      );
    },
  };
}
