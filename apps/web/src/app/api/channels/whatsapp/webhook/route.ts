import { after } from "next/server";
import { createAgentLinks } from "@/lib/chat/agent/chain";
import { handleChatMessage } from "@/lib/chat/handle-chat";
import { allowRequest, gatewayBudget } from "@/lib/chat/rate-limit";
import { getChatStore } from "@/lib/chat/store";
import { getRouteChoiceStore } from "@/lib/channels/whatsapp/choices";
import { getMessageDeduper } from "@/lib/channels/whatsapp/dedupe";
import { appUrlFromEnv, isDryRun } from "@/lib/channels/whatsapp/env";
import { getSubscriberStore } from "@/lib/channels/whatsapp/subscribers";
import { createGeminiTranscriberFromEnv } from "@/lib/channels/whatsapp/transcribe";
import { wahaConfigFromEnv } from "@/lib/channels/whatsapp/waha";
import { handleWhatsAppWebhook } from "@/lib/channels/whatsapp/webhook";
import { redisConfig } from "@/signals/closure-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Na Vercel, o IP do cliente vem do cabeçalho posto pela plataforma. */
function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return request.headers.get("x-real-ip")?.trim() || forwarded || "local";
}

/**
 * WAHA → aqui → `handleChatMessage` (o mesmo do `POST /api/chat`, com `channel: "whatsapp"` e o
 * chatId como `userId`). Com `?dryRun=1` não envia nada pelo WhatsApp e devolve as respostas no corpo.
 */
export async function POST(request: Request): Promise<Response> {
  const dryRun = isDryRun(request.url);
  const store = getChatStore();
  const hasBudget = gatewayBudget(store);
  const ip = clientIp(request);
  const result = await handleWhatsAppWebhook(await request.text(), request.headers, {
    chat: (input) =>
      handleChatMessage(input, {
        store,
        links: createAgentLinks(process.env, hasBudget),
        signalSource: process.env.TRANSIT_SIGNAL_URL?.trim() ? "remote" : "stub",
        log: (line) => console.info(`[whatsapp] ${line}`),
      }),
    appUrl: appUrlFromEnv(),
    waha: dryRun ? undefined : wahaConfigFromEnv(),
    hmacKey: dryRun ? undefined : process.env.WAHA_WEBHOOK_HMAC_KEY?.trim() || undefined,
    isFirstDelivery: getMessageDeduper(),
    choices: getRouteChoiceStore(),
    subscribers: dryRun ? undefined : getSubscriberStore(),
    transcribe: dryRun ? undefined : createGeminiTranscriberFromEnv(process.env, hasBudget),
    // As reações (🤔 → veículo → 👍) seguem depois da resposta HTTP; sem o `after` a Vercel congela a função.
    runAfterResponse: (task) => after(task),
    // O dry run é público: além do passageiro, limita também por IP.
    allow: async (userId) => {
      const checks = [allowRequest(store, `user:whatsapp:${userId}`)];
      if (dryRun) checks.push(allowRequest(store, `ip:${ip}`));
      return (await Promise.all(checks)).every(Boolean);
    },
  });
  return Response.json(result.body, { status: result.status });
}

/** Diagnóstico para o time e os jurados: o canal está ligado ao WAHA? */
export async function GET(): Promise<Response> {
  const waha = wahaConfigFromEnv();
  return Response.json({
    channel: "whatsapp",
    wahaConfigured: Boolean(waha),
    audioConfigured: Boolean(waha && process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()),
    session: waha?.session ?? null,
    hmacRequired: Boolean(process.env.WAHA_WEBHOOK_HMAC_KEY?.trim()),
    dedupe: redisConfig(process.env) ? "redis" : "memory",
    dryRun: "POST ?dryRun=1 com um evento do WAHA devolve as respostas sem enviar",
  });
}
