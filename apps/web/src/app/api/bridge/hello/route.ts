import { NextResponse } from "next/server";
import { askHello, bridgeConfig } from "@/lib/chat/agent/bridge";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** A ponte mata o CLI aos 20 s. */
const TIMEOUT_MS = 22_000;

export async function POST() {
  const headers = { "cache-control": "no-store" };
  const config = bridgeConfig(process.env);
  if (!config) return NextResponse.json({ error: "unconfigured" }, { status: 503, headers });
  try {
    const message = await askHello(config, new Date(), AbortSignal.timeout(TIMEOUT_MS));
    return NextResponse.json({ message }, { headers });
  } catch {
    return NextResponse.json({ error: "bridge" }, { status: 502, headers });
  }
}
