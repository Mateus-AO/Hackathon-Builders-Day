import { NextResponse } from "next/server";
import { createAgentLinks } from "@/lib/chat/agent/chain";
import { handleChatMessage } from "@/lib/chat/handle-chat";
import { allowRequest, gatewayBudget } from "@/lib/chat/rate-limit";
import { chatRequestSchema, MAX_BODY_BYTES } from "@/lib/chat/schema";
import { getChatStore } from "@/lib/chat/store";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function error(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

/** Lê o corpo parando em `limit` bytes, sem confiar no `content-length`. */
async function readLimited(request: Request, limit: number): Promise<string | undefined> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** Na Vercel, o IP do cliente vem do cabeçalho posto pela plataforma. */
function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return request.headers.get("x-real-ip")?.trim() || forwarded || "local";
}

/** Canal web. O WhatsApp chama `handleChatMessage` direto no webhook, com o telefone vindo do servidor. */
export async function POST(request: Request) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return error(413, "Mensagem grande demais");
  const raw = await readLimited(request, MAX_BODY_BYTES);
  if (raw === undefined) return error(413, "Mensagem grande demais");

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return error(400, "Corpo precisa ser JSON válido");
  }
  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) {
    const tooLong = parsed.error.issues.some((i) => i.path[0] === "text" && i.code === "too_big");
    return tooLong ? error(413, "Texto grande demais (até 500 caracteres)") : error(400, "Pedido fora do formato");
  }
  if (parsed.data.channel !== "web") return error(400, "Este endereço atende só o canal web");

  const store = getChatStore();
  const [ipOk, userOk] = await Promise.all([
    allowRequest(store, `ip:${clientIp(request)}`),
    allowRequest(store, `user:${parsed.data.userId}`),
  ]);
  if (!ipOk || !userOk) return error(429, "Muitas mensagens em pouco tempo. Espere um minuto.");

  try {
    const response = await handleChatMessage(parsed.data, {
      store,
      links: createAgentLinks(process.env, gatewayBudget(store)),
      signalSource: process.env.TRANSIT_SIGNAL_URL?.trim() ? "remote" : "stub",
      log: (line) => console.info(`[chat] ${line}`),
    });
    return NextResponse.json(response);
  } catch (cause) {
    // Detalhe só no log; o texto do passageiro não vai junto.
    console.error("[chat] falha inesperada", cause instanceof Error ? cause.name : "erro");
    return error(503, "Não consegui responder agora. Tente de novo em instantes.");
  }
}
