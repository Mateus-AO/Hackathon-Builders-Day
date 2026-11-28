import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DONE_REACTION, startStatusReactions, THINKING_REACTION } from "./reactions";

/** WAHA falso em que cada reação fica em voo até o teste soltá-la. */
function controllableWaha() {
  const started: string[] = [];
  const finished: string[] = [];
  const releases: (() => void)[] = [];
  const react = (reaction: string) =>
    new Promise<void>((resolve) => {
      started.push(reaction);
      releases.push(() => {
        finished.push(reaction);
        resolve();
      });
    });
  const releaseNext = async () => {
    releases.shift()?.();
    await vi.advanceTimersByTimeAsync(0);
  };
  return { react, started, finished, releaseNext };
}

describe("startStatusReactions", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("lets a vehicle already in flight finish before sending 👍, so 👍 is the last reaction", async () => {
    const waha = controllableWaha();
    const reactions = startStatusReactions({ react: waha.react, optedIn: async () => true, pickVehicle: () => "🚌" });
    await vi.advanceTimersByTimeAsync(0);
    await waha.releaseNext(); // 🤔
    await vi.advanceTimersByTimeAsync(1000); // 🚌 sai e fica em voo

    const queue = reactions.done(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(waha.started).toEqual([THINKING_REACTION, "🚌"]);

    await waha.releaseNext(); // 🚌 termina
    await vi.advanceTimersByTimeAsync(1000); // janela do 🚌
    await waha.releaseNext(); // 👍
    await queue;
    expect(waha.started).toEqual([THINKING_REACTION, "🚌", DONE_REACTION]);
    expect(waha.finished).toEqual([THINKING_REACTION, "🚌", DONE_REACTION]);
  });

  it("on a reply under 1s still shows the vehicle at 1s and 👍 at least 1s after it", async () => {
    const sent: { reaction: string; at: number }[] = [];
    const react = async (reaction: string) => {
      sent.push({ reaction, at: Date.now() });
    };
    const t0 = Date.now();
    const reactions = startStatusReactions({ react, optedIn: async () => true, pickVehicle: () => "🚌" });
    await vi.advanceTimersByTimeAsync(200); // a resposta sai em 200 ms
    const queue = reactions.done(true);
    await vi.advanceTimersByTimeAsync(5000);
    await queue;

    expect(sent.map((s) => s.reaction)).toEqual([THINKING_REACTION, "🚌", DONE_REACTION]);
    const [, vehicle, done] = sent;
    expect(vehicle!.at - t0).toBeGreaterThanOrEqual(1000);
    expect(done!.at - vehicle!.at).toBeGreaterThanOrEqual(1000);
  });

  it("keeps the vehicle queued behind a slow 🤔 and sends 👍 after it", async () => {
    const waha = controllableWaha();
    const reactions = startStatusReactions({ react: waha.react, optedIn: async () => true, pickVehicle: () => "🚌" });
    await vi.advanceTimersByTimeAsync(1000); // 🤔 ainda em voo; 🚌 entra na fila atrás dele

    const queue = reactions.done(true);
    await waha.releaseNext(); // 🤔
    await waha.releaseNext(); // 🚌
    await vi.advanceTimersByTimeAsync(1000); // janela do 🚌
    await waha.releaseNext(); // 👍
    await queue;
    expect(waha.finished).toEqual([THINKING_REACTION, "🚌", DONE_REACTION]);
  });

  it("still sends 👍 when the vehicle reaction fails, without waiting a window for it", async () => {
    const react = vi.fn(async (reaction: string) => {
      if (reaction === "🚌") throw new Error("WAHA 500");
    });
    const reactions = startStatusReactions({ react, optedIn: async () => true, pickVehicle: () => "🚌" });
    await vi.advanceTimersByTimeAsync(1000);
    const queue = reactions.done(true);
    await vi.advanceTimersByTimeAsync(0);
    await queue;
    expect(react.mock.calls.map(([r]) => r)).toEqual([THINKING_REACTION, "🚌", DONE_REACTION]);
  });

  it("does not send 👍 when the reply was not sent, and leaves no timer behind", async () => {
    const react = vi.fn(async () => {});
    const reactions = startStatusReactions({ react, optedIn: async () => true });
    await vi.advanceTimersByTimeAsync(0);
    await reactions.done(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(react.mock.calls).toEqual([[THINKING_REACTION]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sends nothing when the opt-in lookup fails", async () => {
    const react = vi.fn(async () => {});
    const reactions = startStatusReactions({
      react,
      optedIn: async () => {
        throw new Error("redis fora");
      },
    });
    await vi.advanceTimersByTimeAsync(1000);
    await reactions.done(true);
    expect(react).not.toHaveBeenCalled();
  });
});
