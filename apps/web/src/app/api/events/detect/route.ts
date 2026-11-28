import { NextResponse } from "next/server";
import { z } from "zod";
import { getReplay, REPLAY_DEFAULT_AT, REPLAY_FROM, REPLAY_TO } from "@/lib/events/replay";
import { runDetection } from "@/lib/events/service";
import { getEventStore } from "@/lib/events/store";
import { createTriageModels } from "@/lib/events/triage";
import { requireGestor } from "../../closures/gestor-auth";
import { invalid, readJson, unavailable } from "../http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({
  line: z.string().default("483"),
  at: z.iso.datetime({ offset: true }).default(REPLAY_DEFAULT_AT),
});

/** Roda o detector no instante `at` do replay (horário simulado) e tria os novos. */
export async function POST(request: Request) {
  const denied = requireGestor(request);
  if (denied) return denied;
  const parsed = schema.safeParse((await readJson(request)) ?? {});
  if (!parsed.success) return invalid(parsed.error);
  const { line, at } = parsed.data;
  const replay = getReplay(line);
  const time = Date.parse(at);
  if (!replay || time < Date.parse(REPLAY_FROM) || time > Date.parse(REPLAY_TO)) {
    return NextResponse.json({ error: `Replay disponível para as linhas 483 e 557 entre ${REPLAY_FROM} e ${REPLAY_TO}` }, { status: 400 });
  }
  try {
    const events = await runDetection(replay, Math.floor(time / 1000), {
      store: getEventStore(),
      models: createTriageModels(process.env),
      log: (message) => console.info(`[eventos] ${message}`),
    });
    return NextResponse.json({ replay: true, simulatedAt: at, source: replay.source, events });
  } catch (error) {
    return unavailable("detectar", error);
  }
}
