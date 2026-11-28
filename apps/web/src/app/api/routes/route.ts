import { NextResponse } from "next/server";
import { z } from "zod";
import type { ChatResponse, RouteRequest } from "@/domain/types";
import { isInRio } from "@/lib/chat/places";
import { allowRequest } from "@/lib/chat/rate-limit";
import { getChatStore } from "@/lib/chat/store";
import { planRoutesDetailed } from "@/lib/routing";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BODY_BYTES = 4096;

const placeSchema = z.object({
  location: z.object({
    lat: z.number().finite(),
    lng: z.number().finite(),
  }),
  name: z.string().trim().min(1).max(120).optional(),
});

const routeBodySchema = z.object({
  origin: placeSchema,
  destination: placeSchema,
  departAt: z.string().datetime({ offset: true }).optional(),
});

function rioNow(now: Date): string {
  return new Date(now.getTime() - 3 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "-03:00");
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return request.headers.get("x-real-ip")?.trim() || forwarded || "local";
}

function error(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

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

export async function POST(request: Request) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return error(413, "Pedido grande demais");
  const raw = await readLimited(request, MAX_BODY_BYTES);
  if (raw === undefined) return error(413, "Pedido grande demais");

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return error(400, "Corpo precisa ser JSON válido");
  }

  const parsed = routeBodySchema.safeParse(json);
  if (!parsed.success) return error(400, "Origem e destino precisam de coordenadas válidas");

  const { origin, destination, departAt } = parsed.data;
  if (!isInRio(origin.location) || !isInRio(destination.location)) {
    return error(400, "Origem e destino precisam ficar dentro do município do Rio");
  }

  const store = getChatStore();
  if (!(await allowRequest(store, `routes-ip:${clientIp(request)}`))) {
    return error(429, "Muitos pedidos em pouco tempo. Espere um minuto.");
  }

  const routeRequest: RouteRequest = {
    origin,
    destination,
    departAt: departAt ?? rioNow(new Date()),
  };

  try {
    const result = await planRoutesDetailed(routeRequest);
    const from = origin.name ?? "Origem";
    const to = destination.name ?? "Destino";
    const response: ChatResponse = {
      status: "routes",
      message: result.routes.length > 0 ? `De ${from} para ${to}.` : `Não achei caminho de transporte público de ${from} para ${to} agora.`,
      request: routeRequest,
      routes: result.routes,
      avoidedClosures: result.avoidedClosures.map((c) => ({
        segmentId: c.segmentId,
        location: c.location,
        reasons: c.reasons,
      })),
      sources: { agent: "demo", signals: result.signalSource },
    };
    return NextResponse.json(response);
  } catch (cause) {
    console.error("[routes] roteamento falhou", cause instanceof Error ? cause.name : "erro");
    return error(503, "Não consegui calcular rotas agora. Tente de novo em instantes.");
  }
}
