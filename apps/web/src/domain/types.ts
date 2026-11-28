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

export type ChatChannel = "web" | "whatsapp";

/** Mensagem do passageiro para `handleChatMessage`, vinda de qualquer canal. */
export type ChatRequest = {
  channel: ChatChannel;
  /** Cookie anônimo na web, telefone no WhatsApp. Chave da conversa em andamento. */
  userId: string;
  /** Até 500 caracteres. */
  text: string;
  /** GPS do passageiro, se compartilhou. Vira a origem quando ela falta no texto. */
  location?: LatLng;
};

/**
 * O que a tela ou o WhatsApp devem fazer com a resposta:
 * - `need_origin` / `need_destination`: pedir o que falta (na web, `need_origin` mostra o botão de GPS).
 * - `not_found`: um lugar citado não foi reconhecido.
 * - `routes`: pedido completo; `routes` traz as rotas (pode vir vazio se não há caminho).
 * - `arrivals`: resposta a "quando chega a linha X no ponto Y", com a previsão do modelo em `message`.
 * - `unavailable`: o roteamento falhou agora; tentar de novo.
 * - `saved_routine`: reservado para a issue de rotinas; ainda não é emitido.
 */
export type ChatStatus =
  | "need_origin"
  | "need_destination"
  | "not_found"
  | "routes"
  | "arrivals"
  | "unavailable"
  | "saved_routine";

/** Quem escreveu a resposta: a ponte para o CLI, o AI Gateway ou o modo demo, sem modelo. */
export type AgentSource = "bridge" | "gateway" | "demo";

/** Bloqueio que a rota desviou, para o mapa. */
export type AvoidedClosureInfo = { segmentId: string; location: LatLng; reasons: readonly string[] };

export type ChatResponse = {
  status: ChatStatus;
  /** Texto puro (sem HTML nem markdown), pronto para mostrar ou mandar no WhatsApp. */
  message: string;
  /** O que foi entendido, quando o pedido está completo. */
  request?: RouteRequest;
  /** Vazio fora de `routes`. */
  routes: RankedRoute[];
  avoidedClosures: AvoidedClosureInfo[];
  sources: { agent: AgentSource; signals: TransitSignalProvider["source"] };
};

/** Tipos de evento da Trilha 1. `interdicao` só existe por cadastro manual do operador. */
export type EventKind = "atraso" | "viagem_nao_saiu" | "desvio" | "comboio" | "buraco" | "interdicao";

/** Candidato a evento, com evidência. Vira uma linha de `eventos.csv`. */
export type TransitEvent = {
  id: string;
  /** ISO 8601 UTC. No replay, é o horário simulado. */
  detectedAt: string;
  kind: EventKind;
  line: string;
  vehicleId?: string;
  stopId?: string;
  description: string;
  evidence: string;
  /** De 0 a 1. */
  confidence: number;
  /** Regra, modelo ou `manual`. */
  detector: string;
  /** Onde foi, para o mapa e para uma eventual interdição. */
  location?: LatLng;
};

export type TriageRecommendation = "avisar" | "nao_avisar";

export type EventTriage = {
  evaluatedAt: string;
  /** Modelo que triou; `regra-triagem-v1` quando nenhum modelo respondeu. */
  model: string;
  confidence: number;
  recommendation: TriageRecommendation;
  /** Vazio quando a recomendação é não avisar. */
  suggestedText: string;
  justification: string;
};

/** O que o operador fez com a recomendação da IA. */
export type HumanVerdict = "aceitou" | "ajustou" | "rejeitou";

export type EventDecision = {
  verdict: HumanVerdict;
  operator: string;
  decidedAt: string;
  /** Aviso publicado ao passageiro. Vazio: nada foi publicado. */
  finalText: string;
  /** Interdição criada por esta decisão. */
  closureId?: string;
};

export type EventRecord = { event: TransitEvent; triage: EventTriage; decision?: EventDecision };
