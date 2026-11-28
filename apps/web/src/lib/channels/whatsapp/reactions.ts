export const THINKING_REACTION = "🤔";
export const DONE_REACTION = "👍";
export const VEHICLE_REACTIONS = ["🚌", "🚇", "🚕", "🚲", "🚊", "🛴", "⛴️", "🚁"] as const;
export const VEHICLE_DELAY_MS = 1000;
/** Tempo mínimo que o veículo fica na mensagem antes de o 👍 substituí-lo. */
export const VEHICLE_VISIBLE_MS = 1000;
export const REACTION_TIMEOUT_MS = 3000;

export type StatusReactions = {
  /**
   * Encerra a sequência. Com `replied`, o veículo ainda sai e o 👍 entra depois da janela dele;
   * sem `replied`, o veículo pendente é descartado e não há 👍. Devolve uma promessa que nunca
   * rejeita e resolve quando a última reação terminou, para o `after` da rota manter viva.
   */
  done(replied: boolean): Promise<void>;
};

function randomVehicle(): string {
  return VEHICLE_REACTIONS[Math.floor(Math.random() * VEHICLE_REACTIONS.length)]!;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 🤔 ao receber, um veículo `delayMs` depois e 👍 quando a resposta sai, nunca antes de o veículo
 * ficar `visibleMs` na mensagem. O WhatsApp mostra só a última reação de cada pessoa, então sem
 * essas janelas uma resposta rápida trocaria tudo por 👍. As chamadas ao WAHA saem uma por vez,
 * na ordem da fila, e o 👍 entra na fila depois do veículo: é sempre a última. Sem opt-in, nada sai.
 */
export function startStatusReactions(options: {
  react: (reaction: string) => Promise<void>;
  optedIn: () => Promise<boolean>;
  delayMs?: number;
  visibleMs?: number;
  pickVehicle?: () => string;
}): StatusReactions {
  const enabled = options.optedIn().catch(() => false);
  const visibleMs = options.visibleMs ?? VEHICLE_VISIBLE_MS;
  let tail: Promise<void> = Promise.resolve();
  let outcome: "pending" | "replied" | "abandoned" = "pending";
  let vehicleQueued = false;
  let vehicleShownAt: number | undefined;
  let settle!: () => void;
  const settled = new Promise<void>((resolve) => (settle = resolve));

  const send = async (reaction: string): Promise<boolean> => {
    try {
      await options.react(reaction);
      return true;
    } catch (error) {
      console.warn("[whatsapp] reação pelo WAHA falhou", error instanceof Error ? error.message : "erro");
      return false;
    }
  };
  const enqueue = (step: () => Promise<unknown>) => {
    tail = tail.then(async () => {
      if (await enabled) await step();
    });
  };
  const finish = () => {
    if (outcome === "replied") {
      enqueue(async () => {
        if (vehicleShownAt !== undefined) await sleep(vehicleShownAt + visibleMs - Date.now());
        await send(DONE_REACTION);
      });
    }
    void tail.then(settle);
  };

  enqueue(() => send(THINKING_REACTION));
  const timer = setTimeout(() => {
    vehicleQueued = true;
    enqueue(async () => {
      if (outcome === "abandoned") return;
      if (await send((options.pickVehicle ?? randomVehicle)())) vehicleShownAt = Date.now();
    });
    if (outcome === "replied") finish();
  }, options.delayMs ?? VEHICLE_DELAY_MS);

  return {
    done(replied) {
      if (outcome !== "pending") return settled;
      outcome = replied ? "replied" : "abandoned";
      if (!replied) clearTimeout(timer);
      // Resposta antes do veículo: o timer segue e enfileira veículo e 👍 quando disparar.
      if (!replied || vehicleQueued) finish();
      return settled;
    },
  };
}
