/** Ajustes do passageiro, salvos no aparelho. Fica fora de ajustes.tsx para o assistente importar sem ciclo. */
export type Summary = { id: string; time: string; days: string; target: string; on: boolean };
export type Settings = {
  on: Record<"wa" | "waHours" | "push" | "avoid" | "access" | "bigText" | "loc" | "nearRoutes" | "dark", boolean>;
  summaries: Summary[];
  walk: number;
  modes: Record<"bus" | "metro" | "vlt" | "trem", boolean>;
};

export const DEFAULT_SETTINGS: Settings = {
  on: { wa: true, waHours: true, push: true, avoid: true, access: false, bigText: false, loc: true, nearRoutes: true, dark: false },
  summaries: [
    { id: "s1", time: "7:00", days: "Seg a sex", target: "Ir pro trabalho", on: true },
    { id: "s2", time: "17:30", days: "Seg a sex", target: "Voltar pra casa", on: true },
    { id: "s3", time: "12:30", days: "Ter e qui", target: "Ir pra faculdade", on: false },
  ],
  walk: 1,
  modes: { bus: true, metro: true, vlt: true, trem: false },
};

export const WALKS = ["5 min", "10 min", "15 min", "20 min"];
export const MODE_NAMES = { bus: "Ônibus", metro: "Metrô", vlt: "VLT", trem: "Trem" } as const;
