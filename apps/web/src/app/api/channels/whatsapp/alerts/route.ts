import {
  alertRecipientsFromEnv,
  type ProactiveAlert,
  resolveAlertRecipients,
  sendProactiveAlert,
} from "@/lib/channels/whatsapp/alerts";
import { appUrlFromEnv, isDryRun } from "@/lib/channels/whatsapp/env";
import { getSubscriberStore } from "@/lib/channels/whatsapp/subscribers";
import { secretsMatch, wahaConfigFromEnv } from "@/lib/channels/whatsapp/waha";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function hasValidToken(request: Request): boolean {
  const expected = process.env.ALERTS_TOKEN?.trim();
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  return Boolean(expected && given && secretsMatch(given, expected));
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

function parseAlert(body: unknown): (ProactiveAlert & { chatIds?: string[] }) | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { title, message, chatIds } = body as Record<string, unknown>;
  if (typeof title !== "string" || !title.trim() || typeof message !== "string" || !message.trim()) return undefined;
  if (chatIds === undefined) return { title, message };
  return isStringArray(chatIds) ? { title, message, chatIds } : undefined;
}

/**
 * Alerta proativo de um evento aprovado no Gestor Público. Envio real exige
 * `Authorization: Bearer $ALERTS_TOKEN`; `?dryRun=1` mostra o texto e os destinatários sem enviar.
 */
export async function POST(request: Request): Promise<Response> {
  const dryRun = isDryRun(request.url);
  if (!dryRun && !hasValidToken(request)) {
    return Response.json({ error: "envio real exige Authorization: Bearer <ALERTS_TOKEN>" }, { status: 401 });
  }

  const alert = parseAlert(await request.json().catch(() => undefined));
  if (!alert) {
    return Response.json({ error: "corpo esperado: { title, message, chatIds? }" }, { status: 400 });
  }

  const waha = dryRun ? undefined : wahaConfigFromEnv();
  if (!dryRun && !waha) {
    return Response.json({ error: "WAHA_BASE_URL e WAHA_API_KEY não configurados" }, { status: 503 });
  }

  const recipients = await resolveAlertRecipients({
    explicit: alert.chatIds,
    envRecipients: alertRecipientsFromEnv(),
    subscribers: getSubscriberStore(),
  });
  const result = await sendProactiveAlert(alert, {
    waha,
    recipients,
    appUrl: appUrlFromEnv(),
  });
  return Response.json({ dryRun, ...result });
}
