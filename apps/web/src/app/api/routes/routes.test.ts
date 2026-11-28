import { describe, expect, it } from "vitest";
import type { ChatResponse } from "@/domain/types";
import { POST } from "./route";

function req(body: unknown, ip = "198.51.100.10") {
  return new Request("http://localhost/api/routes", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/routes", () => {
  it("calcula rotas diretamente a partir de coordenadas válidas no Rio", async () => {
    const res = await POST(
      req(
        {
          origin: { name: "Copacabana", location: { lat: -22.9711, lng: -43.1822 } },
          destination: { name: "Maracanã", location: { lat: -22.9121, lng: -43.2302 } },
        },
        "198.51.100.11",
      ),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as ChatResponse;
    expect(data.status).toBe("routes");
    expect(data.message).toContain("Copacabana");
    expect(data.message).toContain("Maracanã");
    expect(data.routes.length).toBeGreaterThan(0);
    expect(data.routes[0]!.segments.length).toBeGreaterThan(0);
    expect(data.request?.origin.name).toBe("Copacabana");
    expect(data.request?.destination.name).toBe("Maracanã");
  });

  it("rejeita coordenadas fora do município do Rio", async () => {
    const res = await POST(
      req(
        {
          origin: { name: "São Paulo", location: { lat: -23.5505, lng: -46.6333 } },
          destination: { name: "Maracanã", location: { lat: -22.9121, lng: -43.2302 } },
        },
        "198.51.100.12",
      ),
    );
    expect(res.status).toBe(400);
  });

  it("rejeita JSON inválido", async () => {
    const res = await POST(req("{broken", "198.51.100.13"));
    expect(res.status).toBe(400);
  });

  it("rejeita corpo acima do limite com 413", async () => {
    const res = await POST(req("x".repeat(5000), "198.51.100.14"));
    expect(res.status).toBe(413);
  });

  it("rejeita departAt inválido ou nome acima de 120 caracteres", async () => {
    const badDate = await POST(
      req(
        {
          origin: { name: "Copacabana", location: { lat: -22.9711, lng: -43.1822 } },
          destination: { name: "Maracanã", location: { lat: -22.9121, lng: -43.2302 } },
          departAt: "ontem",
        },
        "198.51.100.15",
      ),
    );
    expect(badDate.status).toBe(400);

    const longName = await POST(
      req(
        {
          origin: { name: "A".repeat(121), location: { lat: -22.9711, lng: -43.1822 } },
          destination: { name: "Maracanã", location: { lat: -22.9121, lng: -43.2302 } },
        },
        "198.51.100.16",
      ),
    );
    expect(longName.status).toBe(400);
  });
});
