import { createBasicPassengerAgent } from "@/lib/channels/basic-agent";
import { appUrlFromEnv, isDryRun } from "@/lib/channels/whatsapp/env";
import { wahaConfigFromEnv } from "@/lib/channels/whatsapp/waha";
import { handleWhatsAppWebhook } from "@/lib/channels/whatsapp/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Um agente por instância, para a memória da conversa (origem pendente) durar entre mensagens. */
const agent = createBasicPassengerAgent();

/** WAHA → aqui. Com `?dryRun=1` não envia nada pelo WhatsApp e devolve as respostas no corpo. */
export async function POST(request: Request): Promise<Response> {
  const dryRun = isDryRun(request.url);
  const result = await handleWhatsAppWebhook(await request.text(), request.headers, {
    agent,
    appUrl: appUrlFromEnv(),
    waha: dryRun ? undefined : wahaConfigFromEnv(),
    hmacKey: dryRun ? undefined : process.env.WAHA_WEBHOOK_HMAC_KEY?.trim() || undefined,
  });
  return Response.json(result.body, { status: result.status });
}

/** Diagnóstico para o time e os jurados: o canal está ligado ao WAHA? */
export async function GET(): Promise<Response> {
  const waha = wahaConfigFromEnv();
  return Response.json({
    channel: "whatsapp",
    wahaConfigured: Boolean(waha),
    session: waha?.session ?? null,
    hmacRequired: Boolean(process.env.WAHA_WEBHOOK_HMAC_KEY?.trim()),
    dryRun: "POST ?dryRun=1 com um evento do WAHA devolve as respostas sem enviar",
  });
}
