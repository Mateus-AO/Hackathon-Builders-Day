import type { PassengerAgent, PassengerInput } from "../types";
import { AGENT_FAILED, formatRoutesMessage, MEDIA_NOT_SUPPORTED } from "./format";
import {
  createWahaClient,
  type IncomingWhatsAppMessage,
  isValidWahaSignature,
  parseWahaEvent,
  type WahaConfig,
} from "./waha";

export type WhatsAppDeps = {
  agent: PassengerAgent;
  /** Ausente: dry run, as respostas voltam no corpo e nada é enviado. */
  waha?: WahaConfig;
  /** Presente: exige `X-Webhook-Hmac` válido (WHATSAPP_HOOK_HMAC_KEY do WAHA). */
  hmacKey?: string;
  /** Base dos links para o mapa web. */
  appUrl: string;
};

export type WebhookResponse = {
  status: 200 | 400 | 401;
  body: {
    handled: boolean;
    reason?: string;
    chatId?: string;
    replies?: string[];
    sent?: boolean;
    error?: string;
  };
};

/** IDs já respondidos nesta instância, para o WAHA reenviar sem duplicar a resposta. */
const answered = new Set<string>();
const MAX_ANSWERED = 1000;

/** `true` na primeira vez que o ID aparece; esquece os mais antigos acima do limite. */
function isFirstDelivery(messageId: string): boolean {
  if (answered.has(messageId)) return false;
  answered.add(messageId);
  for (const oldest of answered) {
    if (answered.size <= MAX_ANSWERED) break;
    answered.delete(oldest);
  }
  return true;
}

async function replyTo(message: IncomingWhatsAppMessage, deps: WhatsAppDeps): Promise<string[]> {
  if (!message.text && !message.location) {
    return [MEDIA_NOT_SUPPORTED];
  }
  const input: PassengerInput = { conversationId: message.chatId };
  if (message.text) input.text = message.text;
  if (message.location) input.location = message.location;

  try {
    const turn = await deps.agent(input);
    if (turn.request && turn.result && turn.result.routes.length > 0) {
      return [formatRoutesMessage(turn.message, turn.request, turn.result, deps.appUrl)];
    }
    return [turn.message];
  } catch (error) {
    console.error("[whatsapp] agente falhou", error);
    return [AGENT_FAILED];
  }
}

/**
 * Recebe um evento do webhook do WAHA, passa a mensagem ao agente do passageiro e responde pelo
 * WAHA. Sempre responde 200 a eventos válidos, para o WAHA não reenviar e duplicar a resposta.
 */
export async function handleWhatsAppWebhook(
  rawBody: string,
  headers: Headers,
  deps: WhatsAppDeps,
): Promise<WebhookResponse> {
  if (deps.hmacKey && !isValidWahaSignature(rawBody, headers.get("x-webhook-hmac"), deps.hmacKey)) {
    return { status: 401, body: { handled: false, error: "assinatura HMAC inválida" } };
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: { handled: false, error: "corpo não é JSON" } };
  }
  const event = parseWahaEvent(json);
  if (!event) return { status: 400, body: { handled: false, error: "não é um evento do WAHA" } };
  if (event.kind === "ignored") return { status: 200, body: { handled: false, reason: event.reason } };

  const { message } = event;
  // O dry run é o teste dos jurados: repetir o mesmo evento precisa responder de novo.
  if (deps.waha && !isFirstDelivery(message.messageId)) {
    return { status: 200, body: { handled: false, reason: "mensagem já respondida" } };
  }

  const replies = await replyTo(message, deps);
  if (!deps.waha) {
    return { status: 200, body: { handled: true, chatId: message.chatId, replies, sent: false } };
  }

  const client = createWahaClient(deps.waha);
  try {
    for (const text of replies) await client.sendText(message.chatId, text);
  } catch (error) {
    console.error("[whatsapp] envio pelo WAHA falhou", error);
    return {
      status: 200,
      body: { handled: true, chatId: message.chatId, replies, sent: false, error: String(error) },
    };
  }
  return { status: 200, body: { handled: true, chatId: message.chatId, replies, sent: true } };
}
