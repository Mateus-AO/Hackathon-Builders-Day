import type { EventKind, EventRecord } from "@/domain/types";
import { formatProactiveAlert, type ProactiveAlert } from "./format";
import type { SubscriberStore } from "./subscribers";
import { createWahaClient, type WahaConfig } from "./waha";

export type { ProactiveAlert };

export type ProactiveAlertDeps = {
  /** Ausente: dry run, devolve o texto e os destinatários sem enviar. */
  waha?: WahaConfig;
  recipients: readonly string[];
  appUrl: string;
};

export type ProactiveAlertResult = {
  text: string;
  recipients: string[];
  sent: string[];
  failed: { chatId: string; error: string }[];
};

const EVENT_KIND_LABEL = {
  atraso: "Atraso",
  viagem_nao_saiu: "Viagem não saiu",
  desvio: "Desvio",
  comboio: "Comboio",
  // Na Trilha 1 (SMTR), "buraco" é intervalo longo entre ônibus da mesma linha, não buraco na via.
  buraco: "Buraco na operação",
  interdicao: "Interdição",
} as const satisfies Record<EventKind, string>;

/** Lista de chats fixos que recebem alertas proativos (`WAHA_ALERT_CHAT_IDS`, separados por vírgula). */
export function alertRecipientsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.WAHA_ALERT_CHAT_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

function dedupeChatIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}

/**
 * Resolve quem recebe um alerta proativo: se `explicit` veio no pedido, usa só essa lista;
 * senão, junta os chats fixos (`WAHA_ALERT_CHAT_IDS`) com os passageiros que mandaram `avisar`.
 */
export async function resolveAlertRecipients(input: {
  explicit?: readonly string[];
  envRecipients: readonly string[];
  subscribers: Pick<SubscriberStore, "list">;
}): Promise<string[]> {
  if (input.explicit !== undefined) return dedupeChatIds(input.explicit);
  const subscribed = await input.subscribers.list();
  return dedupeChatIds([...input.envRecipients, ...subscribed]);
}

/**
 * Monta o alerta de WhatsApp para uma decisão que publicou texto ao passageiro; `undefined` se nada foi publicado.
 * Evento detectado no replay do GPS leva `[Replay AAAA-MM-DD]`, como a interdição em `events/service.ts`,
 * para nunca parecer ao vivo.
 */
export function alertForEventRecord(record: EventRecord): ProactiveAlert | undefined {
  const message = record.decision?.finalText.trim();
  if (!message) return undefined;
  const { event } = record;
  const label = EVENT_KIND_LABEL[event.kind];
  const line = event.line.trim();
  const replay = event.detector === "manual" ? "" : `[Replay ${event.detectedAt.slice(0, 10)}] `;
  return { title: `${replay}${line ? `${label} — Linha ${line}` : label}`, message };
}

export type DecisionAlertOutcome =
  | { kind: "skipped"; reason: "no_published_text" | "waha_not_configured" | "no_recipients" }
  | { kind: "sent"; result: ProactiveAlertResult };

/** Dispara o alerta proativo de uma decisão aprovada no Gestor Público para todos os inscritos. */
export async function notifyDecisionAlert(
  record: EventRecord,
  deps: {
    waha?: WahaConfig;
    envRecipients: readonly string[];
    subscribers: Pick<SubscriberStore, "list">;
    appUrl: string;
  },
): Promise<DecisionAlertOutcome> {
  const alert = alertForEventRecord(record);
  if (!alert) return { kind: "skipped", reason: "no_published_text" };
  if (!deps.waha) return { kind: "skipped", reason: "waha_not_configured" };
  const recipients = await resolveAlertRecipients({
    envRecipients: deps.envRecipients,
    subscribers: deps.subscribers,
  });
  if (recipients.length === 0) return { kind: "skipped", reason: "no_recipients" };
  const result = await sendProactiveAlert(alert, { waha: deps.waha, recipients, appUrl: deps.appUrl });
  return { kind: "sent", result };
}

/**
 * Envia pelo WhatsApp um alerta que o gestor aprovou no modo Gestor Público (Trilha 1, Nível 3).
 * Um chat que falha não impede os outros.
 */
export async function sendProactiveAlert(alert: ProactiveAlert, deps: ProactiveAlertDeps): Promise<ProactiveAlertResult> {
  const text = formatProactiveAlert(alert, deps.appUrl);
  const recipients = [...new Set(deps.recipients)];
  const result: ProactiveAlertResult = { text, recipients, sent: [], failed: [] };
  if (!deps.waha) return result;

  const client = createWahaClient(deps.waha);
  for (const chatId of recipients) {
    try {
      await client.sendText(chatId, text);
      result.sent.push(chatId);
    } catch (error) {
      result.failed.push({ chatId, error: String(error) });
    }
  }
  return result;
}
