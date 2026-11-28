import line483 from "./data/replay-483.json";
import line557 from "./data/replay-557.json";
import type { Replay } from "./detector";

const REPLAYS: Record<string, Replay> = {
  "483": line483 as unknown as Replay,
  "557": line557 as unknown as Replay,
};

export const REPLAY_LINES = Object.keys(REPLAYS);

/** Janela do replay no sábado 21/11/2026, no horário do Rio. */
export const REPLAY_FROM = "2026-11-21T10:20:00-03:00";
export const REPLAY_TO = "2026-11-21T11:30:00-03:00";
export const REPLAY_DEFAULT_AT = "2026-11-21T11:10:00-03:00";

export function getReplay(line: string): Replay | undefined {
  return Object.hasOwn(REPLAYS, line) ? REPLAYS[line] : undefined;
}
