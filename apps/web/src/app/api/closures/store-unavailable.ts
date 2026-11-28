import { NextResponse } from "next/server";

/** Falha do store vira 503 sem vazar detalhes; o erro real fica no log. */
export function storeUnavailable(action: string, error: unknown): NextResponse {
  console.error(`Falha ao ${action} interdição`, error);
  return NextResponse.json({ error: "Armazenamento de interdições indisponível" }, { status: 503 });
}
