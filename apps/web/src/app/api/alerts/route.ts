import { NextResponse } from "next/server";
import { getEventStore } from "@/lib/events/store";
import { unavailable } from "../events/http";

export const dynamic = "force-dynamic";

/** Avisos aprovados por um operador, para o passageiro. Sem token. */
export async function GET() {
  try {
    const alerts = (await getEventStore().list())
      .flatMap(({ event, decision }) =>
        decision?.finalText
          ? [{ eventId: event.id, line: event.line, kind: event.kind, text: decision.finalText, publishedAt: decision.decidedAt,
               ...(event.detector !== "manual" && { replayAt: event.detectedAt }), ...(event.location && { location: event.location }) }]
          : [],
      )
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    return NextResponse.json({ alerts });
  } catch (error) {
    return unavailable("listar avisos", error);
  }
}
