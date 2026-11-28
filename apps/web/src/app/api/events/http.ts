import { NextResponse } from "next/server";
import type { z } from "zod";

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

export function invalid(error: z.ZodError) {
  const fields = [...new Set(error.issues.map((i) => i.path.join(".") || "corpo"))].join(", ");
  return NextResponse.json({ error: `Pedido fora do formato: ${fields}` }, { status: 400 });
}

export function unavailable(action: string, error: unknown) {
  console.error(`[eventos] falha ao ${action}`, error instanceof Error ? error.message : "erro");
  return NextResponse.json({ error: "Eventos indisponíveis agora. Tente de novo." }, { status: 503 });
}
