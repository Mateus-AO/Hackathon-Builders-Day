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
    await waha.releaseNext(); // 👍
    await queue;
    expect(waha.started).toEqual([THINKING_REACTION, "🚌", DONE_REACTION]);
    expect(waha.finished).toEqual([THINKING_REACTION, "🚌", DONE_REACTION]);
  });

  it("drops a vehicle that was queued but had not left yet when the reply goes out", async () => {
    const waha = controllableWaha();
    const reactions = startStatusReactions({ react: waha.react, optedIn: async () => true, pickVehicle: () => "🚌" });
    await vi.advanceTimersByTimeAsync(1000); // 🤔 ainda em voo; 🚌 entra na fila atrás dele

    const queue = reactions.done(true);
    await waha.releaseNext(); // 🤔
    await waha.releaseNext(); // 👍
    await queue;
    expect(waha.started).toEqual([THINKING_REACTION, DONE_REACTION]);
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
