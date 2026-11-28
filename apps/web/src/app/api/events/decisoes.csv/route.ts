import { decisionsCsv } from "@/lib/events/csv";
import { getEventStore } from "@/lib/events/store";
import { unavailable } from "../http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return new Response(decisionsCsv(await getEventStore().list()), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="decisoes.csv"' },
    });
  } catch (error) {
    return unavailable("exportar", error);
  }
}
