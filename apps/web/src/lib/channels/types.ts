import type { LatLng, RouteRequest } from "@/domain/types";
import type { RoutingResult } from "@/lib/routing";

/** Uma mensagem do passageiro, já sem o formato do canal (WhatsApp, web...). */
export type PassengerInput = {
  /** Estável por passageiro no canal; chave da memória da conversa. */
  conversationId: string;
  text?: string;
  /** GPS ou localização compartilhada; vale como origem. */
  location?: LatLng;
  /** ISO 8601 com fuso. Ausente: agora. */
  at?: string;
};

/**
 * O que o agente responde a um turno. Sem `request`/`result`, o agente ainda precisa de algo
 * (ex.: a origem) e `message` é a pergunta.
 */
export type AgentTurn = {
  /** Texto em português para o passageiro. */
  message: string;
  request?: RouteRequest;
  result?: RoutingResult;
};

/**
 * Agente do passageiro, agnóstico de canal. A #13 entrega o agente com IA; até lá os canais usam
 * `createBasicPassengerAgent()`.
 */
export type PassengerAgent = (input: PassengerInput) => Promise<AgentTurn>;
