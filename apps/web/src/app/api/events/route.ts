import { NextResponse } from "next/server";
import { REPLAY_DEFAULT_AT, REPLAY_FROM, REPLAY_LINES, REPLAY_TO } from "@/lib/events/replay";
import { addManualEvent, manualEventSchema } from "@/lib/events/service";
import { getEventStore } from "@/lib/events/store";
import { createTriageModels } from "@/lib/events/triage";
import { requireGestor } from "../closures/gestor-auth";
import { invalid, readJson, unavailable } from "./http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Eventos com triagem e decisão, mais novos primeiro, e a janela do replay. */
export async function GET() {
  try {
    const events = (await getEventStore().list()).sort((a, b) => b.event.detectedAt.localeCompare(a.event.detectedAt));
    return NextResponse.json({
      events,
      replay: { lines: REPLAY_LINES, from: REPLAY_FROM, to: REPLAY_TO, defaultAt: REPLAY_DEFAULT_AT },
    });
  } catch (error) {
    return unavailable("listar", error);
  }
}

/** Cadastro manual pelo operador; a IA tria antes de aparecer na fila. */
export async function POST(request: Request) {
  const denied = requireGestor(request);
  if (denied) return denied;
  const parsed = manualEventSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalid(parsed.error);
  try {
    const record = await addManualEvent(parsed.data, {
      store: getEventStore(),
      models: createTriageModels(process.env),
      log: (line) => console.info(`[eventos] ${line}`),
    });
    return NextResponse.json({ record }, { status: 201 });
  } catch (error) {
    return unavailable("salvar", error);
  }
}
