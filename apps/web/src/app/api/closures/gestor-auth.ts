import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { sessionUser } from "@/lib/gestor/session";

const isDeployed = () => process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);

/**
 * Escrita de interdições exige `Authorization: Bearer $GESTOR_TOKEN` ou o cookie de
 * sessão assinado que o login do painel (`/api/gestor/login`) entrega.
 * Sem GESTOR_TOKEN, libera só fora do deploy (npm run dev, testes); no deploy recusa,
 * para ninguém bloquear ou liberar vias pela URL pública.
 */
export function requireGestor(request: Request): NextResponse | undefined {
  if (sessionUser(request)) return undefined;
  const expected = process.env.GESTOR_TOKEN?.trim();
  if (!expected) {
    return isDeployed()
      ? NextResponse.json({ error: "GESTOR_TOKEN não configurado no servidor" }, { status: 401 })
      : undefined;
  }
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length === b.length && timingSafeEqual(a, b)) return undefined;
  return NextResponse.json({ error: "Exige Authorization: Bearer <GESTOR_TOKEN>" }, { status: 401 });
}
