import { after, NextResponse } from "next/server";
import { alertForEventRecord, alertRecipientsFromEnv, notifyDecisionAlert } from "@/lib/channels/whatsapp/alerts";
import { appUrlFromEnv } from "@/lib/channels/whatsapp/env";
import { getSubscriberStore } from "@/lib/channels/whatsapp/subscribers";
import { wahaConfigFromEnv } from "@/lib/channels/whatsapp/waha";
import { decideEvent, DecisionError, decisionSchema } from "@/lib/events/service";
import { getEventStore } from "@/lib/events/store";
import { getClosureStore } from "@/signals";
import { sessionUser } from "@/lib/gestor/session";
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
    // Com sessão do painel, o operador é o usuário que entrou, não o que o cliente mandar.
    const input = { ...parsed.data, operator: sessionUser(request) ?? parsed.data.operator };
    const record = await decideEvent((await params).id, input, { store: getEventStore(), closures: getClosureStore() });
    const waha = wahaConfigFromEnv();
    if (waha && alertForEventRecord(record)) {
      after(async () => {
        try {
          const outcome = await notifyDecisionAlert(record, {
            waha,
            envRecipients: alertRecipientsFromEnv(),
            subscribers: getSubscriberStore(),
            appUrl: appUrlFromEnv(),
          });
          if (outcome.kind === "sent" && outcome.result.failed.length > 0) {
            console.warn("[whatsapp] falhas no alerta proativo da decisão", {
              eventId: record.event.id,
              failedCount: outcome.result.failed.length,
            });
          }
        } catch (error) {
          console.error("[whatsapp] erro ao enviar alerta proativo da decisão", {
            eventId: record.event.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      });
    }
    return NextResponse.json({ record });
  } catch (error) {
    if (error instanceof DecisionError) return NextResponse.json({ error: error.message }, { status: error.status });
    return unavailable("decidir", error);
  }
}
