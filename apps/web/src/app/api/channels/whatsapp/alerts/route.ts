import { timingSafeEqual } from "node:crypto";
import { alertRecipientsFromEnv, broadcastProactiveAlert } from "@/lib/channels/whatsapp/alerts";
import { appUrlFromEnv, isDryRun } from "@/lib/channels/whatsapp/env";
import { wahaConfigFromEnv } from "@/lib/channels/whatsapp/waha";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function hasValidToken(request: Request): boolean {
  const expected = process.env.ALERTS_TOKEN?.trim();
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function parseAlert(body: unknown): { title: string; message: string; chatIds?: string[] } | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { title, message, chatIds } = body as Record<string, unknown>;
  if (typeof title !== "string" || !title.trim() || typeof message !== "string" || !message.trim()) return undefined;
  if (chatIds !== undefined && !(Array.isArray(chatIds) && chatIds.every((id) => typeof id === "string"))) {
    return undefined;
  }
  return { title, message, chatIds: chatIds as string[] | undefined };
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

  const result = await broadcastProactiveAlert(alert, {
    waha,
    recipients: alert.chatIds ?? alertRecipientsFromEnv(),
    appUrl: appUrlFromEnv(),
  });
  return Response.json({ dryRun, ...result });
}
