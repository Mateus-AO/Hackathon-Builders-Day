import { NextResponse } from "next/server";
import { decideEvent, DecisionError, decisionSchema } from "@/lib/events/service";
import { getEventStore } from "@/lib/events/store";
import { getClosureStore } from "@/signals";
import { requireGestor } from "../../../closures/gestor-auth";
import { invalid, readJson, unavailable } from "../../http";

export const dynamic = "force-dynamic";

/** Decisão humana sobre a recomendação da IA. Cada evento é decidido uma vez. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = requireGestor(request);
  if (denied) return denied;
  const parsed = decisionSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalid(parsed.error);
  try {
    const record = await decideEvent((await params).id, parsed.data, { store: getEventStore(), closures: getClosureStore() });
    return NextResponse.json({ record });
  } catch (error) {
    if (error instanceof DecisionError) return NextResponse.json({ error: error.message }, { status: error.status });
    return unavailable("decidir", error);
  }
}
