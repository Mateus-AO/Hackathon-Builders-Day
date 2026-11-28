import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSessionValue, SESSION_COOKIE, sessionCookieOptions } from "@/lib/gestor/session";
import { requireGestor } from "../../closures/gestor-auth";
import { invalid, readJson } from "../../events/http";

export const dynamic = "force-dynamic";

const schema = z.object({
  user: z.string().trim().min(2).max(60),
  password: z.string().min(1).max(200),
  token: z.string().trim().max(500).default(""),
});

const digest = (s: string) => createHash("sha256").update(s).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/** `GESTOR_USERS="ana:senha1;joao:senha2"`. Vazio: qualquer senha serve e só o token protege. */
function users(): Map<string, string> {
  const raw = process.env.GESTOR_USERS?.trim() ?? "";
  return new Map(
    raw
      .split(/[;\n]/)
      .map((pair) => pair.trim())
      .filter(Boolean)
      .flatMap((pair) => {
        const i = pair.indexOf(":");
        return i > 0 ? [[pair.slice(0, i).trim().toLowerCase(), pair.slice(i + 1)] as const] : [];
      }),
  );
}

/**
 * Entrada no painel do Gestor Público. Confere o token com a mesma regra das escritas
 * (`GESTOR_TOKEN`) e, se `GESTOR_USERS` existir, usuário e senha. Deu certo: grava um
 * cookie httpOnly assinado com o usuário. A página /gestor e as escritas conferem esse cookie.
 */
export async function POST(request: Request) {
  const parsed = schema.safeParse(await readJson(request));
  if (!parsed.success) return invalid(parsed.error);
  const { user, password, token } = parsed.data;

  const known = users();
  if (known.size > 0) {
    const expected = known.get(user.toLowerCase());
    if (expected === undefined || !same(password, expected)) {
      return NextResponse.json({ error: "Usuário ou senha inválidos" }, { status: 401 });
    }
  }

  const denied = requireGestor(new Request(request.url, { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  if (denied) return NextResponse.json({ error: "Token do gestor inválido" }, { status: 401 });

  const session = createSessionValue(user);
  if (!session) return NextResponse.json({ error: "Sessão indisponível: configure GESTOR_SESSION_SECRET ou GESTOR_TOKEN no servidor" }, { status: 503 });
  const res = NextResponse.json({ operator: user, passwordChecked: known.size > 0 });
  res.cookies.set(SESSION_COOKIE, session, sessionCookieOptions);
  return res;
}

/** Sair: apaga o cookie de sessão. */
export function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions, maxAge: 0 });
  return res;
}
