import type { TransitSignal } from "@/domain/types";

export const CLEAR_SIGNAL: TransitSignal = { blocked: false, reasons: [] };

/** Junta sinais do mesmo trecho: qualquer bloqueio vence, maior risco, atrasos somados, todos os motivos. */
export function combineSignals(signals: readonly TransitSignal[]): TransitSignal {
  const risks = signals.flatMap((signal) => signal.riskScore ?? []);
  const delays = signals.flatMap((signal) => signal.delaySeconds ?? []);
  return {
    blocked: signals.some((signal) => signal.blocked),
    ...(risks.length > 0 && { riskScore: Math.max(...risks) }),
    ...(delays.length > 0 && { delaySeconds: delays.reduce((total, delay) => total + delay, 0) }),
    reasons: signals.flatMap((signal) => signal.reasons),
  };
}
