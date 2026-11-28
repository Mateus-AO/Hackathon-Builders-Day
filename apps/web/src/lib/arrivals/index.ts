import snapshot from "./data/arrivals-snapshot.json";

/**
 * Previsões de chegada do modelo do Theo (`apps/model`), congeladas no instante
 * `snapshotAt`: não há GPS ao vivo no deploy. Gerado por
 * `scripts/build-arrivals-snapshot.py`. Tudo que sai daqui é simulado.
 */
export type ArrivalsSnapshot = {
  readonly snapshotAt: string;
  readonly source: string;
  /** stop_id → linha (`servico`) → segundos depois de `snapshotAt`, em ordem crescente. */
  readonly stops: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>>;
};

/** Próximas chegadas da linha na parada, em segundos; `undefined` se o modelo não previu nenhuma. */
export type ArrivalLookup = (stopId: string, line: string) => readonly number[] | undefined;

export const ARRIVALS_SNAPSHOT: ArrivalsSnapshot = snapshot;

export const ARRIVALS_LABEL = "Simulado: previsão do modelo de chegada para sábado 03/01 às 11h10";

export function createArrivalLookup(data: ArrivalsSnapshot): ArrivalLookup {
  return (stopId, line) => data.stops[stopId]?.[line];
}

export const lookupArrivals: ArrivalLookup = createArrivalLookup(ARRIVALS_SNAPSHOT);

/** Todas as linhas com previsão na parada, da chegada mais próxima para a mais distante. */
export function arrivalsAtStop(
  stopId: string,
  data: ArrivalsSnapshot = ARRIVALS_SNAPSHOT,
): { line: string; seconds: readonly number[] }[] {
  return Object.entries(data.stops[stopId] ?? {})
    .map(([line, seconds]) => ({ line, seconds }))
    .sort((a, b) => a.seconds[0]! - b.seconds[0]!);
}
