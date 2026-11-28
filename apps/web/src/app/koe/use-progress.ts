"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Barra de espera simulada: avança em passos aleatórios até `CAP` e só chega a 100% quando a resposta volta. */
export type Progress = { pct: number; ms: number };

export const STEPS = [
  "Entendendo seu pedido",
  "Localizando origem e destino",
  "Consultando previsões de chegada",
  "Checando interdições e riscos",
  "Comparando as rotas",
  "Montando a resposta",
] as const;

const CAP = 92;
const FINISH_MS = 300;
const IDLE: Progress = { pct: 0, ms: 0 };

const between = (min: number, max: number) => min + Math.random() * (max - min);

export function stepLabel(pct: number): string {
  return STEPS[Math.min(STEPS.length - 1, Math.floor((pct / 100) * STEPS.length))] ?? STEPS[0];
}

export function useProgress() {
  const [progress, setProgress] = useState<Progress>(IDLE);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pct = useRef(0);

  const stop = useCallback(() => clearTimeout(timer.current), []);
  useEffect(() => stop, [stop]);

  const start = useCallback(() => {
    stop();
    pct.current = 0;
    setProgress(IDLE);
    const tick = () => {
      const ms = between(350, 1100);
      pct.current = Math.min(CAP, pct.current + between(3, 14) * (1 - pct.current / 100));
      setProgress({ pct: pct.current, ms });
      if (pct.current < CAP) timer.current = setTimeout(tick, ms);
    };
    timer.current = setTimeout(tick, 50);
  }, [stop]);

  /** Leva a barra a 100% em 0,3 s, de onde ela estiver, e resolve quando termina. */
  const finish = useCallback(() => {
    stop();
    setProgress({ pct: 100, ms: FINISH_MS });
    return new Promise<void>((resolve) => {
      timer.current = setTimeout(() => {
        pct.current = 0;
        setProgress(IDLE);
        resolve();
      }, FINISH_MS + 50);
    });
  }, [stop]);

  return { progress, start, finish };
}
