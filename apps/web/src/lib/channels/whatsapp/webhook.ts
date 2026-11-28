import type { ChatRequest, ChatResponse } from "@/domain/types";
import { chatRequestSchema, MAX_TEXT_CHARS } from "@/lib/chat/schema";
import type { MessageDeduper } from "./dedupe";
import {
  AGENT_FAILED,
  formatChatReply,
  MEDIA_NOT_SUPPORTED,
  OPT_IN_CONFIRMED,
  OPT_OUT_CONFIRMED,
  SUBSCRIPTION_FAILED,
} from "./format";
import { REACTION_TIMEOUT_MS, startStatusReactions, type StatusReactions } from "./reactions";
import type { SubscriberStore } from "./subscribers";
import {
  createWahaClient,
  type IncomingWhatsAppMessage,
  isValidWahaSignature,
  parseWahaEvent,
  type WahaClient,
  type WahaConfig,
} from "./waha";

export type WhatsAppDeps = {
  /** `handleChatMessage` já ligado ao store e ao agente; o mesmo contrato do `POST /api/chat`. */
  chat: (input: ChatRequest) => Promise<ChatResponse>;
  /** Ausente: dry run, as respostas voltam no corpo e nada é enviado. */
  waha?: WahaConfig;
  /** Presente: exige `X-Webhook-Hmac` válido (WHATSAPP_HOOK_HMAC_KEY do WAHA). */
  hmacKey?: string;
  /** Base dos links para o mapa web. */
  appUrl: string;
  /** Descarta reentregas do WAHA. Só vale com WAHA ligado: o dry run responde toda vez. */
  isFirstDelivery?: MessageDeduper;
  /**
   * Inscrições pedidas com `avisar`/`parar`. Só grava com WAHA ligado: o dry run só mostra a resposta.
   * As reações de status (🤔, veículo, 👍) também só vão para quem está inscrito.
   */
  subscribers?: Pick<SubscriberStore, "add" | "remove" | "list">;
  /** Mantém viva a fila de reações depois da resposta HTTP (o `after` do Next na rota). */
  runAfterResponse?: (task: Promise<void>) => void;
  /** Limite de mensagens por passageiro; `false` não responde. */
  allow?: (userId: string) => Promise<boolean>;
};

export type WebhookResponse = {
  status: 200 | 400 | 401 | 429;
  body: {
    handled: boolean;
    reason?: string;
    chatId?: string;
    replies?: string[];
    sent?: boolean;
    error?: string;
    /** O que o chat respondeu, para o dry run mostrar o mesmo contrato da web. */
    chat?: Pick<ChatResponse, "status" | "sources">;
  };
};

/**
 * Só localização, sem texto: o `ChatRequest` exige texto. Esta frase não cita lugar nenhum
 * (nem para as regras do modo demo, que não acham conector nem resposta curta), então o chat
 * usa o pin como origem.
 */
export const LOCATION_ONLY_TEXT = "Já mandei meu ponto de partida pelo GPS, pode seguir";

type SubscriptionCommand = "avisar" | "parar";

/** Só o comando sozinho (`avisar`, `/Parar!`); uma frase que contém a palavra segue para o roteamento. */
function parseSubscriptionCommand(text: string | undefined): SubscriptionCommand | undefined {
  const match = text?.trim().match(/^\/?(avisar|parar)[!.?]?$/i);
  return match ? (match[1]!.toLowerCase() as SubscriptionCommand) : undefined;
}

async function applySubscriptionCommand(
  command: SubscriptionCommand,
  chatId: string,
  deps: WhatsAppDeps,
): Promise<string> {
  const confirmation = command === "avisar" ? OPT_IN_CONFIRMED : OPT_OUT_CONFIRMED;
  if (!deps.waha || !deps.subscribers) return confirmation;
  try {
    await (command === "avisar" ? deps.subscribers.add(chatId) : deps.subscribers.remove(chatId));
    return confirmation;
  } catch (error) {
    console.warn(`[whatsapp] falha ao processar ${command}`, error instanceof Error ? error.message : "");
    return SUBSCRIPTION_FAILED;
  }
}

function toChatRequest(message: IncomingWhatsAppMessage): ChatRequest | undefined {
  const text = message.text?.slice(0, MAX_TEXT_CHARS) ?? (message.location ? LOCATION_ONLY_TEXT : undefined);
  const parsed = chatRequestSchema.safeParse({
    channel: "whatsapp",
    userId: message.chatId,
    text,
    ...(message.location ? { location: message.location } : {}),
  });
  return parsed.success ? parsed.data : undefined;
}

async function replyTo(
  message: IncomingWhatsAppMessage,
  deps: WhatsAppDeps,
): Promise<{ replies: string[]; chat?: WebhookResponse["body"]["chat"] }> {
  const input = toChatRequest(message);
  if (!input) return { replies: [MEDIA_NOT_SUPPORTED] };
  try {
    const response = await deps.chat(input);
    return { replies: [formatChatReply(response, deps.appUrl)], chat: { status: response.status, sources: response.sources } };
  } catch (error) {
    console.error("[whatsapp] chat falhou", error instanceof Error ? error.name : "erro");
    return { replies: [AGENT_FAILED] };
  }
}

/**
 * Recebe um evento do webhook do WAHA, passa a mensagem para `handleChatMessage` e responde pelo
 * WAHA. Sempre responde 200 a eventos válidos com WAHA ligado, para o WAHA não reenviar e
 * duplicar a resposta.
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
  if (deps.waha && deps.isFirstDelivery && !(await deps.isFirstDelivery(message.messageId))) {
    return { status: 200, body: { handled: false, reason: "mensagem já respondida" } };
  }
  if (deps.allow && !(await deps.allow(message.chatId))) {
    // Sem resposta pelo WhatsApp, para não alimentar um loop com outro robô.
    return { status: deps.waha ? 200 : 429, body: { handled: false, reason: "muitas mensagens em pouco tempo" } };
  }

  const client = deps.waha ? createWahaClient(deps.waha) : undefined;
  const subscribers = deps.subscribers;
  const reactions =
    client && subscribers
      ? startStatusReactions({
          react: (reaction) => client.react(message.messageId, reaction, REACTION_TIMEOUT_MS),
          optedIn: async () => (await subscribers.list()).includes(message.chatId),
        })
      : undefined;
  let replied = false;
  try {
    const response = await answer(message, deps, client);
    replied = response.body.sent === true;
    return response;
  } finally {
    if (reactions) finishReactions(reactions, replied, deps);
  }
}

function finishReactions(reactions: StatusReactions, replied: boolean, deps: WhatsAppDeps): void {
  const queue = reactions.done(replied);
  try {
    deps.runAfterResponse?.(queue);
  } catch (error) {
    console.warn("[whatsapp] não deu para agendar as reações", error instanceof Error ? error.name : "erro");
  }
}

async function answer(
  message: IncomingWhatsAppMessage,
  deps: WhatsAppDeps,
  client: WahaClient | undefined,
): Promise<WebhookResponse> {
  const command = parseSubscriptionCommand(message.text);
  const { replies, chat } = command
    ? { replies: [await applySubscriptionCommand(command, message.chatId, deps)], chat: undefined }
    : await replyTo(message, deps);
  if (!client) {
    return { status: 200, body: { handled: true, chatId: message.chatId, replies, sent: false, chat } };
  }

  try {
    for (const text of replies) await client.sendText(message.chatId, text);
  } catch (error) {
    console.error("[whatsapp] envio pelo WAHA falhou", error);
    return {
      status: 200,
      body: { handled: true, chatId: message.chatId, replies, sent: false, chat, error: "envio pelo WAHA falhou" },
    };
  }
  return { status: 200, body: { handled: true, chatId: message.chatId, replies, sent: true, chat } };
}
