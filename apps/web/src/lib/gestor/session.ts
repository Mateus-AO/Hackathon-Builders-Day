import { createHmac, timingSafeEqual } from "node:crypto";

/** Cookie de sessão do painel do Gestor Público: `usuário.expira.assinatura`, httpOnly. */
export const SESSION_COOKIE = "koe_gestor";
export const SESSION_TTL_S = 12 * 60 * 60;

const isDeployed = () => process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);

/** Chave da assinatura. No deploy sem GESTOR_SESSION_SECRET nem GESTOR_TOKEN não há sessão possível. */
function secret(): string | undefined {
  const s = process.env.GESTOR_SESSION_SECRET?.trim() || process.env.GESTOR_TOKEN?.trim();
  if (s) return s;
  return isDeployed() ? undefined : "koe-dev-sem-token";
}

const sign = (key: string, payload: string) => createHmac("sha256", key).update(payload).digest("base64url");

export function createSessionValue(user: string, now = Date.now()): string | undefined {
  const key = secret();
  if (!key) return undefined;
  const payload = `${Buffer.from(user).toString("base64url")}.${Math.floor(now / 1000) + SESSION_TTL_S}`;
  return `${payload}.${sign(key, payload)}`;
}

/** Devolve o operador da sessão, ou undefined se o cookie faltar, vencer ou não bater a assinatura. */
export function readSessionValue(value: string | undefined, now = Date.now()): string | undefined {
  const key = secret();
  if (!key || !value) return undefined;
  const [userB64, exp, mac] = value.split(".");
  if (!userB64 || !exp || !mac) return undefined;
  const expected = Buffer.from(sign(key, `${userB64}.${exp}`));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return undefined;
  if (Number(exp) * 1000 < now) return undefined;
  const user = Buffer.from(userB64, "base64url").toString("utf8");
  return user || undefined;
}

/** Lê o operador direto do header Cookie de uma Request. */
export function sessionUser(request: Request): string | undefined {
  const raw = request.headers.get("cookie") ?? "";
  const hit = raw.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return readSessionValue(hit ? decodeURIComponent(hit.slice(SESSION_COOKIE.length + 1)) : undefined);
}

export const sessionCookieOptions = {
  httpOnly: true,
  secure: isDeployed(),
  sameSite: "strict" as const,
  path: "/",
  maxAge: SESSION_TTL_S,
};
