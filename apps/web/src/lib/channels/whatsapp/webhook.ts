import type { ChatRequest, ChatResponse } from "@/domain/types";
import { chatRequestSchema, MAX_TEXT_CHARS } from "@/lib/chat/schema";
import { parseRouteChoice, type RouteChoice, type RouteChoiceStore } from "./choices";
import type { MessageDeduper } from "./dedupe";
import {
  AGENT_FAILED,
  AUDIO_FAILED,
  formatAudioReply,
  formatChatReply,
  formatRoutesReply,
  MEDIA_NOT_SUPPORTED,
  OPT_IN_CONFIRMED,
  OPT_OUT_CONFIRMED,
  SUBSCRIPTION_FAILED,
} from "./format";
import { REACTION_TIMEOUT_MS, startStatusReactions, type StatusReactions } from "./reactions";
import type { SubscriberStore } from "./subscribers";
import type { AudioTranscriber } from "./transcribe";
import {
  createWahaClient,
  type DownloadedMedia,
  type IncomingAudio,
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
  /** Transcreve áudios recebidos pelo WAHA. Ausente: pede para o passageiro escrever. */
  transcribe?: AudioTranscriber;
  /** Tempo máximo para transcrever um áudio (padrão: 12 s). */
  audioTimeoutMs?: number;
  /**
   * Opções da última busca de cada chat: a resposta à pergunta "que tipo de rota?" manda a rota
   * escolhida. Ausente: a pergunta sai, mas a escolha não é lembrada.
   */
  choices?: RouteChoiceStore;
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
const DEFAULT_AUDIO_TIMEOUT_MS = 12_000;

type SubscriptionCommand = "avisar" | "parar";
type ReplyResult = { replies: string[]; chat?: WebhookResponse["body"]["chat"] };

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

async function replyToChat(rawInput: unknown, deps: WhatsAppDeps, onInvalid: string): Promise<ReplyResult> {
  const parsed = chatRequestSchema.safeParse(rawInput);
  if (!parsed.success) return { replies: [onInvalid] };
  try {
    const response = await deps.chat(parsed.data);
    const chat = { status: response.status, sources: response.sources };
    if (response.status === "routes" && response.request && response.routes.length > 0) {
      const { text, choices } = formatRoutesReply({ ...response, request: response.request }, deps.appUrl);
      await rememberChoices(parsed.data.userId, choices, deps);
      return { replies: [text], chat };
    }
    return { replies: [formatChatReply(response, deps.appUrl)], chat };
  } catch (error) {
    console.error("[whatsapp] chat falhou", error instanceof Error ? error.name : "erro");
    return { replies: [AGENT_FAILED] };
  }
}

async function rememberChoices(chatId: string, choices: RouteChoice[], deps: WhatsAppDeps): Promise<void> {
  if (!deps.choices) return;
  try {
    await deps.choices.set(chatId, choices);
  } catch (error) {
    console.warn("[whatsapp] não deu para guardar as opções de rota", error instanceof Error ? error.message : "");
  }
}

async function pendingChoice(chatId: string, text: string, deps: WhatsAppDeps): Promise<RouteChoice | undefined> {
  if (!deps.choices) return undefined;
  try {
    const choices = await deps.choices.get(chatId);
    return choices ? parseRouteChoice(text, choices) : undefined;
  } catch (error) {
    console.warn("[whatsapp] não deu para ler as opções de rota", error instanceof Error ? error.message : "");
    return undefined;
  }
}

async function replyToText(chatId: string, text: string, deps: WhatsAppDeps, onInvalid: string): Promise<ReplyResult> {
  const command = parseSubscriptionCommand(text);
  if (command) {
    return { replies: [await applySubscriptionCommand(command, chatId, deps)] };
  }
  const choice = await pendingChoice(chatId, text, deps);
  if (choice) return { replies: [choice.message] };
  return replyToChat({ channel: "whatsapp", userId: chatId, text: text.slice(0, MAX_TEXT_CHARS) }, deps, onInvalid);
}

async function replyToAudio(
  chatId: string,
  audio: IncomingAudio,
  client: WahaClient | undefined,
  deps: WhatsAppDeps,
): Promise<ReplyResult> {
  if (!client || !audio.url || !deps.transcribe) {
    return { replies: [AUDIO_FAILED] };
  }

  let downloaded: DownloadedMedia;
  try {
    downloaded = await client.downloadMedia(audio.url, undefined, audio.mediaType);
  } catch (error) {
    console.warn("[whatsapp] falha ao processar áudio", "download", error instanceof Error ? error.name : "erro");
    return { replies: [AUDIO_FAILED] };
  }

  let transcript: string;
  try {
    const raw = await deps.transcribe(downloaded, AbortSignal.timeout(deps.audioTimeoutMs ?? DEFAULT_AUDIO_TIMEOUT_MS));
    transcript = raw.trim().slice(0, MAX_TEXT_CHARS).trim();
  } catch (error) {
    console.warn("[whatsapp] falha ao processar áudio", "transcribe", error instanceof Error ? error.name : "erro");
    return { replies: [AUDIO_FAILED] };
  }
  if (!transcript) {
    console.warn("[whatsapp] falha ao processar áudio", "transcribe", "EmptyTranscript");
    return { replies: [AUDIO_FAILED] };
  }

  const result = await replyToText(chatId, transcript, deps, AUDIO_FAILED);
  if (result.replies.length === 1 && result.replies[0] === AUDIO_FAILED) {
    return result;
  }
  return {
    ...result,
    replies: result.replies.map((reply) => formatAudioReply(transcript, reply)),
  };
}

async function replyTo(
  message: IncomingWhatsAppMessage,
  client: WahaClient | undefined,
  deps: WhatsAppDeps,
): Promise<ReplyResult> {
  const { content } = message;
  switch (content.kind) {
    case "text":
      return replyToText(message.chatId, content.text, deps, MEDIA_NOT_SUPPORTED);
    case "location":
      return replyToChat(
        { channel: "whatsapp", userId: message.chatId, text: LOCATION_ONLY_TEXT, location: content.location },
        deps,
        MEDIA_NOT_SUPPORTED,
      );
    case "audio":
      return replyToAudio(message.chatId, content.audio, client, deps);
    case "unsupported":
      return { replies: [MEDIA_NOT_SUPPORTED] };
    default: {
      const _exhaustive: never = content;
      return _exhaustive;
    }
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
  const { replies, chat } = await replyTo(message, client, deps);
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
