import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionValue, readSessionValue, sessionUser, SESSION_COOKIE, SESSION_TTL_S } from "./session";

afterEach(() => vi.unstubAllEnvs());

describe("sessão do gestor", () => {
  it("devolve o usuário de um cookie assinado e recusa adulterado ou vencido", () => {
    vi.stubEnv("GESTOR_TOKEN", "tok");
    const now = Date.UTC(2026, 10, 21, 13);
    const value = createSessionValue("ana.souza", now)!;
    expect(readSessionValue(value, now)).toBe("ana.souza");
    const forged = `${Buffer.from("mallory").toString("base64url")}.${value.split(".").slice(1).join(".")}`;
    expect(readSessionValue(forged, now)).toBeUndefined();
    expect(readSessionValue(value, now + (SESSION_TTL_S + 1) * 1000)).toBeUndefined();
    vi.stubEnv("GESTOR_TOKEN", "outro");
    expect(readSessionValue(value, now)).toBeUndefined();
  });

  it("lê o cookie do header da Request", () => {
    vi.stubEnv("GESTOR_TOKEN", "tok");
    const value = createSessionValue("joao")!;
    const req = new Request("http://x/api", { headers: { cookie: `a=1; ${SESSION_COOKIE}=${value}` } });
    expect(sessionUser(req)).toBe("joao");
    expect(sessionUser(new Request("http://x/api"))).toBeUndefined();
  });
});
