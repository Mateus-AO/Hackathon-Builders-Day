import { describe, expect, it } from "vitest";
import { answerArrivalQuestion, parseArrivalQuestion } from "./arrivals";

describe("parseArrivalQuestion", () => {
  it.each([
    ["Quando chega o 006 no ponto Joaquim Murtinho?", { line: "006", stop: "Joaquim Murtinho" }],
    ["que horas passa a linha 474 na Central?", { line: "474", stop: "Central" }],
    ["quanto tempo pro 6 chegar aqui", { line: "6", stop: null }],
    ["quando passa ônibus no ponto da Joaquim Murtinho, 802", { line: null, stop: "Joaquim Murtinho, 802" }],
    ["quando passa ônibus aqui?", { line: null, stop: null }],
    ["quanto tempo falta pro onibus 157 no ponto Maria Quitéria", { line: "157", stop: "Maria Quitéria" }],
    [
      "quero saber quanto tempo falta pro onibus 157 no ponto Maria Quitéria eu ja sei apra onde quero ir",
      { line: "157", stop: "Maria Quitéria" },
    ],
    ["quanto falta pro 209 na Teixeira Junior?", { line: "209", stop: "Teixeira Junior" }],
  ])("%s", (text, expected) => {
    expect(parseArrivalQuestion(text)).toEqual(expected);
  });

  it.each(["de Copacabana para o Maracanã", "quero ir pro Centro", "Tijuca"])("ignores trip requests: %s", (text) => {
    expect(parseArrivalQuestion(text)).toBeNull();
  });
});

describe("answerArrivalQuestion on the model snapshot", () => {
  const snapshot = { snapshotAt: "2026-01-03T14:10:00Z", source: "test", stops: { "1014O00094C0": { "006": [4, 600], "007": [300] } } };

  it("finds the stop by name and gives the next arrivals with the simulated label", () => {
    const answer = answerArrivalQuestion({ line: "6", stop: "Joaquim Murtinho, 802" }, {}, { snapshot });
    expect(answer.found).toBe(true);
    expect(answer.message).toContain("006: próximo em menos de 1 min, depois em 10 min.");
    expect(answer.message).toContain("Simulado");
  });

  it("finds the nearest stop with a prediction from the passenger location", () => {
    const answer = answerArrivalQuestion({ line: "006", stop: null }, { location: { lat: -22.9135, lng: -43.1881 } }, { snapshot });
    expect(answer).toMatchObject({ found: true });
  });

  it("lists every line at the stop when no line was asked", () => {
    const answer = answerArrivalQuestion({ line: null, stop: "Joaquim Murtinho, 802" }, {}, { snapshot });
    expect(answer.message.split("\n").slice(1, 3)).toEqual(["006: próximo em menos de 1 min, depois em 10 min.", "007: próximo em 5 min."]);
  });

  it("says when the model has no prediction", () => {
    const answer = answerArrivalQuestion({ line: "999", stop: "Joaquim Murtinho" }, {}, { snapshot });
    expect(answer.found).toBe(false);
    expect(answer.message).toContain("Não tenho previsão do modelo para a linha 999");
  });
});
