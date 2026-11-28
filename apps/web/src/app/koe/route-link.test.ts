import { describe, expect, it } from "vitest";
import { mapLink } from "@/lib/channels/whatsapp/format";
import { GET } from "../r/[...code]/route";
import { parseRouteLink } from "./route-link";

describe("parseRouteLink", () => {
  it("faz round-trip com o mapLink gerado pelo bot do WhatsApp", () => {
    const url = mapLink("https://hackathon-builders-day-delta.vercel.app", {
      origin: { name: "Copacabana", location: { lat: -22.9711, lng: -43.1822 } },
      destination: { name: "Maracanã", location: { lat: -22.9121, lng: -43.2302 } },
      departAt: "2026-11-28T15:00:00-03:00",
    });
    // O bot manda o link curto (`/r/...`), que redireciona para o deep link lido aqui.
    const location = GET(new Request(url)).headers.get("location")!;
    const parsed = parseRouteLink(new URL(location).search);
    expect(parsed).toEqual({
      origin: { name: "Copacabana", location: { lat: -22.9711, lng: -43.1822 } },
      destination: { name: "Maracanã", location: { lat: -22.9121, lng: -43.2302 } },
    });
  });

  it("aceita link só com coordenadas, sem fromName/toName", () => {
    const parsed = parseRouteLink("?from=-22.95,-43.18&to=-22.91,-43.18");
    expect(parsed).toEqual({
      origin: { location: { lat: -22.95, lng: -43.18 } },
      destination: { location: { lat: -22.91, lng: -43.18 } },
    });
  });

  it("retorna null quando faltam coordenadas ou estão fora do Rio", () => {
    expect(parseRouteLink("")).toBeNull();
    expect(parseRouteLink("?from=-22.95,-43.18")).toBeNull();
    expect(parseRouteLink("?from=abc,def&to=-22.91,-43.18")).toBeNull();
    expect(parseRouteLink("?from=-23.55,-46.63&to=-22.91,-43.18")).toBeNull();
  });
});
