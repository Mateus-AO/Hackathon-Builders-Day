import { describe, expect, it } from "vitest";
import { broadcastProactiveAlert } from "./alerts";

const alert = {
  title: "Interdição na Av. Presidente Vargas",
  message: "Pista central fechada até 18h por obra. Linhas 485 e 457 desviadas.",
};

function fakeWaha(failFor: string[] = []) {
  const sent: { chatId: string; text: string }[] = [];
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (failFor.includes(body.chatId)) return new Response("no such chat", { status: 404 });
    sent.push({ chatId: body.chatId, text: body.text });
    return new Response("{}", { status: 201 });
  };
  return { sent, config: { baseUrl: "https://waha.test", apiKey: "k", session: "default", fetch } };
}

describe("broadcastProactiveAlert", () => {
  it("sends the approved alert to every subscribed chat, once each", async () => {
    const waha = fakeWaha();
    const result = await broadcastProactiveAlert(alert, {
      waha: waha.config,
      recipients: ["5521911111111@c.us", "5521922222222@c.us", "5521911111111@c.us"],
      appUrl: "https://app.test",
    });

    expect(waha.sent.map((s) => s.chatId)).toEqual(["5521911111111@c.us", "5521922222222@c.us"]);
    expect(waha.sent[0]!.text).toContain("Interdição na Av. Presidente Vargas");
    expect(waha.sent[0]!.text).toContain("Linhas 485 e 457 desviadas.");
    expect(waha.sent[0]!.text).toContain("https://app.test");
    expect(result.sent).toEqual(["5521911111111@c.us", "5521922222222@c.us"]);
    expect(result.failed).toEqual([]);
  });

  it("keeps sending to the others when one chat fails", async () => {
    const waha = fakeWaha(["5521911111111@c.us"]);
    const result = await broadcastProactiveAlert(alert, {
      waha: waha.config,
      recipients: ["5521911111111@c.us", "5521922222222@c.us"],
      appUrl: "https://app.test",
    });
    expect(result.sent).toEqual(["5521922222222@c.us"]);
    expect(result.failed.map((f) => f.chatId)).toEqual(["5521911111111@c.us"]);
  });

  it("previews the text and recipients without sending in a dry run", async () => {
    const result = await broadcastProactiveAlert(alert, {
      recipients: ["5521911111111@c.us"],
      appUrl: "https://app.test",
    });
    expect(result.sent).toEqual([]);
    expect(result.recipients).toEqual(["5521911111111@c.us"]);
    expect(result.text).toContain("Interdição na Av. Presidente Vargas");
  });
});
