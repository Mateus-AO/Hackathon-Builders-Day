import { describe, expect, it } from "vitest";
import { coordsParamsFromRequest, searchFromParams } from "./search-query";

const s = (q: string) => searchFromParams(new URLSearchParams(q));
const text = (q: string) => {
  const r = s(q);
  return r?.kind === "text" ? r.text : r;
};

describe("searchFromParams", () => {
  it("monta o pedido a partir de origem e destino", () => {
    expect(text("from=Botafogo&to=Lapa")).toBe("De Botafogo para Lapa");
  });
  it("usa o texto livre de q como foi escrito", () => {
    expect(text("q=quero ir pra Lapa&from=Centro&to=Tijuca")).toBe("quero ir pra Lapa");
  });
  it("aceita só um dos lados e deixa o servidor pedir o outro", () => {
    expect(text("to=Lapa")).toBe("Quero ir para Lapa");
    expect(text("from=Botafogo")).toBe("Saindo de Botafogo");
  });
  it("sem parâmetros não há busca", () => {
    expect(s("")).toBeNull();
    expect(s("from=%20&to=")).toBeNull();
  });
  it("corta no limite do campo de busca", () => {
    expect(text(`q=${"a".repeat(600)}`)).toHaveLength(500);
  });
  it("link do WhatsApp com coordenadas vai direto ao roteamento", () => {
    const r = s("from=-22.951,-43.184&to=-22.913,-43.18&fromName=Botafogo&toName=Lapa");
    expect(r).toMatchObject({ kind: "coords", origin: { name: "Botafogo", location: { lat: -22.951, lng: -43.184 } }, destination: { name: "Lapa" } });
  });
  it("coordsParamsFromRequest faz round-trip com searchFromParams", () => {
    const params = coordsParamsFromRequest({
      origin: { name: "Botafogo", location: { lat: -22.951, lng: -43.184 } },
      destination: { name: "Lapa", location: { lat: -22.913, lng: -43.18 } },
    });
    expect(searchFromParams(params)).toMatchObject({
      kind: "coords",
      origin: { name: "Botafogo", location: { lat: -22.951, lng: -43.184 } },
      destination: { name: "Lapa", location: { lat: -22.913, lng: -43.18 } },
    });
  });
});
