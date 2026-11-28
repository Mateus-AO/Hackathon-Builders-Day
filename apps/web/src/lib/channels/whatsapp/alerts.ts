import { formatProactiveAlert, type ProactiveAlert } from "./format";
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

/** Lista de chats que recebem alertas proativos (`WAHA_ALERT_CHAT_IDS`, separados por vírgula). */
export function alertRecipientsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.WAHA_ALERT_CHAT_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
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
