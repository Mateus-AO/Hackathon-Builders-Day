import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionValue, SESSION_COOKIE, SESSION_TTL_S } from "@/lib/gestor/session";
import { POST as createClosure } from "../../closures/route";
import { DELETE as logout, POST as login } from "./route";

const cookieStore = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (cookieStore.value ? { value: cookieStore.value } : undefined) }),
}));
vi.mock("../../../gestor/gestor-app", () => ({ GestorApp: () => null, GestorLogin: () => null }));

const closure = {
  kind: "operator",
  reason: "Rua fechada por evento",
  modes: ["bus"],
  zone: { center: { lat: -22.9845, lng: -43.205 }, radiusMeters: 150 },
  approvedBy: "ana",
};
const write = (headers: Record<string, string> = {}) =>
  createClosure(
    new Request("http://localhost/api/closures", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(closure),
    }),
  );
const tryLogin = (body: object) =>
  login(new Request("http://localhost/api/gestor/login", { method: "POST", body: JSON.stringify(body) }));
const cookieOf = (res: Response) => res.headers.get("set-cookie") ?? "";
const sessionFrom = (res: Response) => decodeURIComponent(cookieOf(res).split(";")[0]!.slice(SESSION_COOKIE.length + 1));

beforeEach(() => {
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("GESTOR_TOKEN", "tok-teste");
  vi.stubEnv("GESTOR_USERS", "ana:senha1");
  vi.stubEnv("GESTOR_SESSION_SECRET", "segredo-de-teste");
  cookieStore.value = undefined;
});
afterEach(() => vi.unstubAllEnvs());

describe("login do gestor", () => {
  it("recusa senha errada sem gravar cookie", async () => {
    const res = await tryLogin({ user: "ana", password: "errada", token: "tok-teste" });
    expect(res.status).toBe(401);
    expect(cookieOf(res)).toBe("");
  });

  it("aceita a senha certa e grava cookie httpOnly, Secure, Lax, Path=/ de 8 h", async () => {
    const res = await tryLogin({ user: "ana", password: "senha1", token: "tok-teste" });
    expect(res.status).toBe(200);
    const c = cookieOf(res).toLowerCase();
    expect(c).toContain("httponly");
    expect(c).toContain("secure");
    expect(c).toContain("samesite=lax");
    expect(c).toContain("path=/");
    expect(c).toContain(`max-age=${8 * 60 * 60}`);
  });

  it("falha fechado sem segredo de sessão", async () => {
    vi.stubEnv("GESTOR_SESSION_SECRET", "");
    vi.stubEnv("GESTOR_TOKEN", "");
    vi.stubEnv("GESTOR_USERS", "");
    const res = await tryLogin({ user: "ana", password: "x" });
    expect(res.status).toBe(401);
    expect(cookieOf(res)).toBe("");
  });

  it("logout apaga o cookie", async () => {
    expect(cookieOf(logout())).toMatch(new RegExp(`${SESSION_COOKIE}=;.*Max-Age=0`, "i"));
  });
});

describe("escritas do gestor", () => {
  it("sem sessão e sem token dá 401", async () => {
    expect((await write()).status).toBe(401);
  });

  it("com a sessão do login passa", async () => {
    const session = sessionFrom(await tryLogin({ user: "ana", password: "senha1", token: "tok-teste" }));
    expect((await write({ cookie: `${SESSION_COOKIE}=${session}` })).status).toBe(201);
  });

  it("com o GESTOR_TOKEN passa", async () => {
    expect((await write({ authorization: "Bearer tok-teste" })).status).toBe(201);
  });

  it("recusa cookie forjado, adulterado ou vencido", async () => {
    const now = Date.now();
    const value = createSessionValue("ana", now)!;
    const [, exp, mac] = value.split(".");
    const forged = `${Buffer.from("mallory").toString("base64url")}.${exp}.${mac}`;
    const tampered = `${value.slice(0, -2)}xx`;
    const expired = createSessionValue("ana", now - (SESSION_TTL_S + 60) * 1000)!;
    for (const bad of [forged, tampered, expired, "lixo"]) {
      expect((await write({ cookie: `${SESSION_COOKIE}=${bad}` })).status).toBe(401);
    }
  });
});

describe("GET /gestor", () => {
  it("sem cookie redireciona para o login", async () => {
    const { default: GestorPage } = await import("../../../gestor/page");
    await expect(GestorPage()).rejects.toMatchObject({ digest: expect.stringContaining("/gestor/entrar") });
  });

  it("com cookie adulterado também redireciona", async () => {
    cookieStore.value = `${createSessionValue("ana")!}x`;
    const { default: GestorPage } = await import("../../../gestor/page");
    await expect(GestorPage()).rejects.toMatchObject({ digest: expect.stringContaining("/gestor/entrar") });
  });

  it("com sessão válida renderiza", async () => {
    cookieStore.value = createSessionValue("ana")!;
    const { default: GestorPage } = await import("../../../gestor/page");
    await expect(GestorPage()).resolves.toBeTruthy();
  });
});
