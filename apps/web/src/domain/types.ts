/**
 * Contratos compartilhados entre canal (web), agente, roteamento e sinais.
 * Mudou algo aqui? Avise os donos no board.
 */

export type LatLng = { lat: number; lng: number };

export type TransitMode = "bus" | "metro" | "vlt";
export type SegmentMode = TransitMode | "walk";

export type Place = { location: LatLng; name?: string };
/** Ponta de um trecho a pé: um endereço, o GPS do passageiro ou um ponto do GTFS. */
export type Waypoint = Place & { stopId?: string };
/** Ponto do GTFS. IDs são texto, para não perder zeros à esquerda. */
export type Stop = { stopId: string; name: string; location: LatLng };

export type RankCategory = "fastest" | "cheapest" | "safest";

export type RouteRequest = {
  origin: Place;
  destination: Place;
  /** ISO 8601 com fuso. */
  departAt: string;
  /** O que o passageiro prioriza, em ordem. */
  preferences?: RankCategory[];
};

type SegmentBase = {
  /** Único e estável por aresta do grafo; é a chave das respostas de sinal. */
  id: string;
  /** Traçado de `from` até `to`, com pelo menos as duas pontas. */
  geometry: LatLng[];
  durationSeconds: number;
};

export type WalkSegment = SegmentBase & { mode: "walk"; from: Waypoint; to: Waypoint };
export type VehicleSegment = SegmentBase & { mode: TransitMode; line: string; from: Stop; to: Stop };
export type RouteSegment = WalkSegment | VehicleSegment;

export type CandidateRoute = {
  id: string;
  segments: RouteSegment[];
  /** Total da viagem, incluindo esperas, baldeações e atrasos dos sinais. */
  durationSeconds: number;
  /** Tarifa total em centavos de real. */
  fareCents: number;
};

/** Se a mesma rota ganha duas categorias, vem uma entrada para cada, com o mesmo `id`. */
export type RankedRoute = CandidateRoute & {
  category: RankCategory;
  /** Por que esta rota, em português, para mostrar ao passageiro. */
  reasons: string[];
};

export type TransitSignal = {
  /** `true`: o roteamento não pode usar o trecho. */
  blocked: boolean;
  /** De 0 (sem risco) a 1. Ausente: risco desconhecido. */
  riskScore?: number;
  /** Atraso extra esperado no trecho, em segundos. */
  delaySeconds?: number;
  reasons: string[];
};

export type TransitSignalProvider = {
  /** `stub` são dados de exemplo; a interface deve dizer ao passageiro que são simulados. */
  readonly source: "stub" | "remote";
  /**
   * Devolve uma entrada para cada `segment.id` pedido. Trecho sem informação vem
   * como `{ blocked: false, reasons: [] }`. Rejeita se a fonte falhar.
   * `at` é ISO 8601 com fuso.
   */
  getSignals(segments: readonly RouteSegment[], at: string): Promise<ReadonlyMap<string, TransitSignal>>;
};

/** Origem de uma interdição: prevista (jogo, obra) ou evento aprovado pelo Gestor Público. */
export type ClosureKind = "planned" | "operator";

/** Círculo que bloqueia os trechos que passam por ele. */
export type ClosureZone = { center: LatLng; radiusMeters: number };

/**
 * Interdição ativa que tira trechos do roteamento. Bloqueia um trecho do modo
 * listado em `modes` que cruza `zone` ou toca uma parada de `stopIds`.
 * Tem pelo menos um dos dois alvos.
 */
export type Closure = {
  id: string;
  kind: ClosureKind;
  /** Motivo em português, mostrado ao passageiro. */
  reason: string;
  modes: SegmentMode[];
  zone?: ClosureZone;
  stopIds?: string[];
  /** ISO 8601 com fuso. Sem `startsAt`: já vale. Sem `endsAt`: vale até ser removida. */
  startsAt?: string;
  endsAt?: string;
  /** `id_evento` da Trilha 1 que originou a interdição, se houver. */
  eventId?: string;
  /** Operador que aprovou. */
  approvedBy?: string;
  createdAt: string;
};

/** O que o Gestor Público envia para criar uma interdição. */
export type NewClosure = Omit<Closure, "id" | "createdAt">;
