export const THINKING_REACTION = "🤔";
export const DONE_REACTION = "👍";
export const VEHICLE_REACTIONS = ["🚌", "🚇", "🚕", "🚲", "🚊", "🛴", "⛴️", "🚁"] as const;
export const VEHICLE_DELAY_MS = 1000;
export const REACTION_TIMEOUT_MS = 3000;

export type StatusReactions = {
  /**
   * Encerra a sequência: cancela o veículo pendente e, com `replied`, troca a reação por 👍.
   * Devolve a fila de reações, que nunca rejeita, para o `after` da rota manter viva.
   */
  done(replied: boolean): Promise<void>;
};

function randomVehicle(): string {
  return VEHICLE_REACTIONS[Math.floor(Math.random() * VEHICLE_REACTIONS.length)]!;
}

/**
 * 🤔 ao receber, um veículo `delayMs` depois e 👍 quando a resposta sai. As chamadas ao WAHA
 * saem uma por vez, na ordem da fila, então um veículo já em voo termina antes do 👍 e um
 * veículo que ainda não saiu é descartado: o 👍 é sempre a última reação. Sem opt-in, nada sai.
 */
export function startStatusReactions(options: {
  react: (reaction: string) => Promise<void>;
  optedIn: () => Promise<boolean>;
  delayMs?: number;
  pickVehicle?: () => string;
}): StatusReactions {
  const enabled = options.optedIn().catch(() => false);
  let finished = false;
  let tail: Promise<void> = Promise.resolve();

  const enqueue = (reaction: string, skipIfFinished: boolean) => {
    tail = tail.then(async () => {
      if (!(await enabled) || (skipIfFinished && finished)) return;
      try {
        await options.react(reaction);
      } catch (error) {
        console.warn("[whatsapp] reação pelo WAHA falhou", error instanceof Error ? error.message : "erro");
      }
    });
  };

  enqueue(THINKING_REACTION, true);
  const timer = setTimeout(
    () => enqueue((options.pickVehicle ?? randomVehicle)(), true),
    options.delayMs ?? VEHICLE_DELAY_MS,
  );

  return {
    done(replied) {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        if (replied) enqueue(DONE_REACTION, false);
      }
      return tail;
    },
  };
}
