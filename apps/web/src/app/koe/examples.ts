/**
 * Dados de exemplo das telas que ainda não têm fonte real (rotas salvas e "Perto de você").
 * Toda tela que mostra isto marca como Simulado. As buscas disparadas daqui são reais.
 */
import { TRIP_ICONS } from "./ui";

export type SavedTrip = {
  id: string;
  kind: keyof typeof TRIP_ICONS;
  name: string;
  path: string;
  /** Texto enviado ao /api/chat quando o passageiro abre a rota. */
  query: string;
  codes: string[];
  when: string;
  typical: string;
  problem?: string;
};

export const EXAMPLE_TRIPS: SavedTrip[] = [
  { id: "work", kind: "work", name: "Ir pro trabalho", path: "Botafogo → Lapa", query: "De Botafogo para Lapa", codes: ["L1"], when: "Seg a sex, sai 8h", typical: "23 min até Lapa" },
  { id: "study", kind: "study", name: "Ir pra faculdade", path: "Botafogo → UERJ", query: "De Botafogo para UERJ", codes: ["433"], when: "Ter e qui, sai 13h", typical: "38 min até UERJ", problem: "ALAGAMENTO NO CAMINHO · Praça da Bandeira" },
  { id: "home", kind: "home", name: "Voltar pra casa", path: "Lapa → Botafogo", query: "Da Lapa para Botafogo", codes: ["L1"], when: "Seg a sex, sai 18h", typical: "22 min até Botafogo" },
  { id: "vlt3", kind: "line", name: "VLT Linha 3", path: "Central ⇄ Santos Dumont · linha inteira", query: "Da Central para o Santos Dumont", codes: ["VLT 3"], when: "Aviso de atraso ou interdição", typical: "Linha inteira" },
];

export type NearStop = {
  name: string;
  dist: string;
  mode: "bus" | "metro" | "vlt";
  lines: { code: string; dest: string; eta?: string; status?: "INTERDITADA" | "DESVIADA" | "ATRASO" }[];
};

export const EXAMPLE_STOPS: NearStop[] = [
  { name: "Praia de Botafogo", dist: "120 m · ônibus", mode: "bus", lines: [
    { code: "107", dest: "Central", eta: "4" },
    { code: "433", dest: "Vila Isabel", eta: "9" },
    { code: "474", dest: "Jacaré", status: "DESVIADA" },
  ] },
  { name: "Metrô Botafogo", dist: "350 m · metrô", mode: "metro", lines: [
    { code: "L1", dest: "Uruguai", eta: "3" },
    { code: "L1", dest: "Jardim Oceânico", eta: "6" },
  ] },
  { name: "Rua São Clemente", dist: "500 m · ônibus", mode: "bus", lines: [
    { code: "583", dest: "Cosme Velho", status: "ATRASO" },
    { code: "584", dest: "Leblon", eta: "12" },
  ] },
];

/** Rotas de exemplo têm tempo e alerta fixos: a tela precisa marcar como Simulado. */
export function hasExampleTrips(trips: readonly SavedTrip[]): boolean {
  return trips.some((t) => EXAMPLE_TRIPS.some((e) => e.id === t.id));
}

export type ExampleRisk = { id: string; status: string; tone: "bad" | "detour" | "slow"; text: string; meta: string };

const STOP_TONE = { INTERDITADA: "bad", DESVIADA: "detour", ATRASO: "slow" } as const;

/**
 * Os alertas que o início mostra nos cartões de exemplo, para a aba Riscos listar os mesmos.
 * Sai daqui, e não de uma lista à parte, para as duas telas nunca discordarem.
 */
export function exampleRisks(trips: readonly SavedTrip[]): ExampleRisk[] {
  const fromTrips = trips
    .filter((t) => t.problem && EXAMPLE_TRIPS.some((e) => e.id === t.id))
    .map((t): ExampleRisk => {
      const [status, place] = t.problem!.split(" · ");
      return {
        id: `trip-${t.id}`,
        status: status!.replace(/ NO CAMINHO$/, ""),
        tone: "bad",
        text: place ? `${place}, no caminho de "${t.name}" (${t.path})` : `No caminho de "${t.name}" (${t.path})`,
        meta: `Linha ${t.codes.join(", ")}`,
      };
    });
  const fromStops = EXAMPLE_STOPS.flatMap((st) =>
    st.lines.flatMap((ln): ExampleRisk[] =>
      ln.status
        ? [{ id: `stop-${st.name}-${ln.code}`, status: `${ln.status} · linha ${ln.code}`, tone: STOP_TONE[ln.status], text: `Sentido ${ln.dest}, no ponto ${st.name}`, meta: st.dist }]
        : [],
    ),
  );
  return [...fromTrips, ...fromStops];
}
