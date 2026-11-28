import { describe, expect, it } from "vitest";
import type { EventRecord } from "@/domain/types";
import {
  alertForEventRecord,
  notifyDecisionAlert,
  resolveAlertRecipients,
  sendProactiveAlert,
} from "./alerts";
import { createMemorySubscriberStore } from "./subscribers";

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

describe("sendProactiveAlert", () => {
  it("sends the approved alert to every subscribed chat, once each", async () => {
    const waha = fakeWaha();
    const result = await sendProactiveAlert(alert, {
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
    const result = await sendProactiveAlert(alert, {
      waha: waha.config,
      recipients: ["5521911111111@c.us", "5521922222222@c.us"],
      appUrl: "https://app.test",
    });
    expect(result.sent).toEqual(["5521922222222@c.us"]);
    expect(result.failed.map((f) => f.chatId)).toEqual(["5521911111111@c.us"]);
  });

  it("previews the text and recipients without sending in a dry run", async () => {
    const result = await sendProactiveAlert(alert, {
      recipients: ["5521911111111@c.us"],
      appUrl: "https://app.test",
    });
    expect(result.sent).toEqual([]);
    expect(result.recipients).toEqual(["5521911111111@c.us"]);
    expect(result.text).toContain("Interdição na Av. Presidente Vargas");
  });
});

function eventRecord(overrides: Partial<EventRecord> = {}): EventRecord {
  return {
    event: {
      id: "ev-1",
      detectedAt: "2026-11-28T14:00:00.000Z",
      kind: "atraso",
      line: "483",
      description: "Atraso de 12 min na Av. Brasil",
      evidence: "GPS SMTR",
      confidence: 0.9,
      detector: "regras-gps-v1",
    },
    triage: {
      evaluatedAt: "2026-11-28T14:01:00.000Z",
      model: "regra-triagem-v1",
      confidence: 0.9,
      recommendation: "avisar",
      suggestedText: "Linha 483 com atraso na Av. Brasil.",
      justification: "Evidência forte",
    },
    decision: {
      verdict: "aceitou",
      operator: "Ana",
      decidedAt: "2026-11-28T14:02:00.000Z",
      finalText: "Linha 483 com atraso de 12 min na Av. Brasil.",
    },
    ...overrides,
  };
}

describe("resolveAlertRecipients", () => {
  it("merges env recipients and opted-in passengers without duplicates", async () => {
    const subscribers = createMemorySubscriberStore();
    await subscribers.add("553198641824@c.us");
    await subscribers.add("5521911111111@c.us");

    const recipients = await resolveAlertRecipients({
      envRecipients: ["5521911111111@c.us", "5521999999999@c.us"],
      subscribers,
    });
    expect(recipients).toEqual(["5521911111111@c.us", "5521999999999@c.us", "553198641824@c.us"]);
  });

  it("uses only explicit chatIds when provided", async () => {
    const subscribers = createMemorySubscriberStore();
    await subscribers.add("553198641824@c.us");

    const recipients = await resolveAlertRecipients({
      explicit: [" 5521977777777@c.us ", "5521977777777@c.us"],
      envRecipients: ["5521999999999@c.us"],
      subscribers,
    });
    expect(recipients).toEqual(["5521977777777@c.us"]);
  });
});

describe("alertForEventRecord & notifyDecisionAlert", () => {
  it("marks events detected in the GPS replay with [Replay YYYY-MM-DD] so they never look live", () => {
    expect(alertForEventRecord(eventRecord())).toEqual({
      title: "[Replay 2026-11-28] Atraso — Linha 483",
      message: "Linha 483 com atraso de 12 min na Av. Brasil.",
    });
  });

  it("labels a buraco as a gap in the bus operation, not a damaged road", () => {
    const gap = eventRecord({ event: { ...eventRecord().event, kind: "buraco", line: "557" } });
    expect(alertForEventRecord(gap)?.title).toBe("[Replay 2026-11-28] Buraco na operação — Linha 557");
  });

  it("formats manual events without the replay prefix, with the line when present and without it when blank", () => {
    const withLine = eventRecord({ event: { ...eventRecord().event, detector: "manual" } });
    expect(alertForEventRecord(withLine)?.title).toBe("Atraso — Linha 483");

    const manual = eventRecord({
      event: { ...eventRecord().event, kind: "interdicao", line: "", detector: "manual" },
    });
    expect(alertForEventRecord(manual)).toEqual({
      title: "Interdição",
      message: "Linha 483 com atraso de 12 min na Av. Brasil.",
    });
  });

  it("returns undefined and skips sending when the decision did not publish text", async () => {
    const rejected = eventRecord({
      decision: { verdict: "rejeitou", operator: "Ana", decidedAt: "2026-11-28T14:02:00.000Z", finalText: "" },
    });
    expect(alertForEventRecord(rejected)).toBeUndefined();

    const waha = fakeWaha();
    const subscribers = createMemorySubscriberStore();
    await subscribers.add("553198641824@c.us");

    const outcome = await notifyDecisionAlert(rejected, {
      waha: waha.config,
      envRecipients: [],
      subscribers,
      appUrl: "https://app.test",
    });
    expect(outcome).toEqual({ kind: "skipped", reason: "no_published_text" });
    expect(waha.sent).toEqual([]);
  });

  it("sends the approved event alert to all opted-in and env recipients", async () => {
    const waha = fakeWaha();
    const subscribers = createMemorySubscriberStore();
    await subscribers.add("553198641824@c.us");

    const outcome = await notifyDecisionAlert(eventRecord(), {
      waha: waha.config,
      envRecipients: ["5521911111111@c.us"],
      subscribers,
      appUrl: "https://app.test",
    });

    expect(outcome.kind).toBe("sent");
    expect(waha.sent.map((s) => s.chatId)).toEqual(["5521911111111@c.us", "553198641824@c.us"]);
    expect(waha.sent[0]!.text).toContain("[Replay 2026-11-28] Atraso — Linha 483");
    expect(waha.sent[0]!.text).toContain("Linha 483 com atraso de 12 min na Av. Brasil.");
  });

  it("skips cleanly when WAHA is unconfigured or there are no recipients", async () => {
    const subscribers = createMemorySubscriberStore();
    expect(
      await notifyDecisionAlert(eventRecord(), {
        envRecipients: ["5521911111111@c.us"],
        subscribers,
        appUrl: "https://app.test",
      }),
    ).toEqual({ kind: "skipped", reason: "waha_not_configured" });

    const waha = fakeWaha();
    expect(
      await notifyDecisionAlert(eventRecord(), {
        waha: waha.config,
        envRecipients: [],
        subscribers,
        appUrl: "https://app.test",
      }),
    ).toEqual({ kind: "skipped", reason: "no_recipients" });
  });
});
