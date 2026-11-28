import { NextResponse } from "next/server";
import { checkBridgeHealth } from "@/lib/chat/agent/bridge-health";

export const dynamic = "force-dynamic";

export async function GET() {
  const result = await checkBridgeHealth(process.env);
  return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
}
