import type { CompactPattern, CompactStopTuple, CompactTransitDataset } from "./types";

/**
 * Real-world Rio de Janeiro MetrôRio (Lines 1, 2, 4) and VLT Carioca (Lines 1, 2, 3)
 * station coordinates and inter-station travel times.
 *
 * The SMTR Prefeitura GTFS (gtfs_schedule.zip) covers SPPO buses and MOBI-Rio BRT;
 * merging MetrôRio and VLT Carioca enables true multi-modal routing (bus + metro + VLT).
 */

const METRO_FARE_CENTS = 750; // R$ 7,50
const VLT_FARE_CENTS = 470; // R$ 4,70
const METRO_HEADWAY_SECONDS = 240; // ~4 min
const VLT_HEADWAY_SECONDS = 360; // ~6 min

const STOPS: readonly CompactStopTuple[] = [
  // MetrôRio Linha 1 & 4 (Uruguai -> General Osório -> Jardim Oceânico)
  ["METRO_URUGUAI", "Metrô Uruguai", -22.9317, -43.2397],
  ["METRO_SAENS_PENA", "Metrô Saens Peña", -22.924, -43.2323],
  ["METRO_SAO_FRANCISCO_XAVIER", "Metrô São Francisco Xavier", -22.9204, -43.2238],
  ["METRO_AFONSO_PENA", "Metrô Afonso Pena", -22.918, -43.2181],
  ["METRO_ESTACIO", "Metrô Estácio", -22.9133, -43.2064],
  ["METRO_PRACA_ONZE", "Metrô Praça Onze", -22.9099, -43.2003],
  ["METRO_CENTRAL", "Metrô Central", -22.9039, -43.1916],
  ["METRO_PRESIDENTE_VARGAS", "Metrô Presidente Vargas", -22.9032, -43.1862],
  ["METRO_URUGUAIANA", "Metrô Uruguaiana", -22.9033, -43.1815],
  ["METRO_CARIOCA", "Metrô Carioca", -22.9073, -43.1778],
  ["METRO_CINELANDIA", "Metrô Cinelândia", -22.9112, -43.1753],
  ["METRO_GLORIA", "Metrô Glória", -22.92, -43.1767],
  ["METRO_CATETE", "Metrô Catete", -22.9258, -43.1766],
  ["METRO_LARGO_DO_MACHADO", "Metrô Largo do Machado", -22.9311, -43.1779],
  ["METRO_FLAMENGO", "Metrô Flamengo", -22.9376, -43.1789],
  ["METRO_BOTAFOGO", "Metrô Botafogo", -22.9513, -43.1838],
  ["METRO_CARDEAL_ARCOVERDE", "Metrô Cardeal Arcoverde", -22.9646, -43.1809],
  ["METRO_SIQUEIRA_CAMPOS", "Metrô Siqueira Campos", -22.9671, -43.1866],
  ["METRO_CANTAGALO", "Metrô Cantagalo", -22.9767, -43.1938],
  ["METRO_GENERAL_OSORIO", "Metrô General Osório / Ipanema", -22.9849, -43.1977],
  ["METRO_NOSSA_SRA_DA_PAZ", "Metrô Nossa Senhora da Paz", -22.9838, -43.2068],
  ["METRO_JARDIM_DE_ALAH", "Metrô Jardim de Alah", -22.9831, -43.2146],
  ["METRO_ANTERO_DE_QUENTAL", "Metrô Antero de Quental", -22.985, -43.2233],
  ["METRO_SAO_CONRADO", "Metrô São Conrado", -22.9933, -43.2542],
  ["METRO_JARDIM_OCEANICO", "Metrô Jardim Oceânico / Barra", -23.0069, -43.3108],

  // MetrôRio Linha 2 (Pavuna -> Cidade Nova -> Central ... Botafogo)
  ["METRO_PAVUNA", "Metrô Pavuna", -22.8065, -43.3647],
  ["METRO_COELHO_NETO", "Metrô Coelho Neto", -22.8313, -43.3435],
  ["METRO_IRAJA", "Metrô Irajá", -22.8482, -43.3233],
  ["METRO_VICENTE_DE_CARVALHO", "Metrô Vicente de Carvalho", -22.8541, -43.3114],
  ["METRO_INHAUMA", "Metrô Inhaúma", -22.8744, -43.2834],
  ["METRO_DEL_CASTILHO", "Metrô Nova América / Del Castilho", -22.8789, -43.2719],
  ["METRO_MARIA_DA_GRACA", "Metrô Maria da Graça", -22.8816, -43.2603],
  ["METRO_TRIAGEM", "Metrô Triagem", -22.8969, -43.2443],
  ["METRO_MARACANA", "Metrô Maracanã", -22.9097, -43.2331],
  ["METRO_SAO_CRISTOVAO", "Metrô São Cristóvão", -22.9096, -43.2219],
  ["METRO_CIDADE_NOVA", "Metrô Cidade Nova", -22.9087, -43.2063],

  // VLT Carioca (Centro / Porto / Rodoviária / Santos Dumont / Praça XV)
  ["VLT_GENTILEZA", "VLT Terminal Gentileza", -22.8979, -43.2102],
  ["VLT_RODOVIARIA", "VLT Rodoviária", -22.8994, -43.2078],
  ["VLT_PRAIA_FORMOSA", "VLT Praia Formosa", -22.9016, -43.2044],
  ["VLT_AQUARIO", "VLT Utopia AquaRio", -22.8935, -43.1924],
  ["VLT_PARADA_DOS_NAVIOS", "VLT Parada dos Navios", -22.8961, -43.1869],
  ["VLT_PARADA_DOS_MUSEUS", "VLT Parada dos Museus", -22.8963, -43.1816],
  ["VLT_SAO_BENTO", "VLT São Bento", -22.8979, -43.1794],
  ["VLT_CANDELARIA", "VLT Candelária (Av. Rio Branco)", -22.9012, -43.1786],
  ["VLT_SETE_DE_SETEMBRO", "VLT Sete de Setembro (Av. Rio Branco)", -22.9048, -43.1778],
  ["VLT_CARIOCA", "VLT Carioca (Av. Rio Branco)", -22.9074, -43.1773],
  ["VLT_CINELANDIA", "VLT Cinelândia", -22.9114, -43.1755],
  ["VLT_ANTONIO_CARLOS", "VLT Antônio Carlos", -22.9102, -43.1704],
  ["VLT_SANTOS_DUMONT", "VLT Aeroporto Santos Dumont", -22.9113, -43.167],
  ["VLT_CENTRAL", "VLT Central", -22.9039, -43.1912],
  ["VLT_SAARA", "VLT Saara", -22.9045, -43.1856],
  ["VLT_TIRADENTES", "VLT Tiradentes", -22.9065, -43.1826],
  ["VLT_COLOMBO", "VLT Colombo", -22.9049, -43.177],
  ["VLT_PRACA_XV", "VLT Praça XV", -22.9032, -43.1732],
];

const IDX = new Map<string, number>(STOPS.map((tuple, i) => [tuple[0], i]));

function stopIndices(ids: readonly string[]): number[] {
  return ids.map((id) => {
    const idx = IDX.get(id);
    if (idx === undefined) {
      throw new Error(`Unknown static stop id: ${id}`);
    }
    return idx;
  });
}

function makeBidirectionalPatterns(
  idBase: string,
  line: string,
  mode: "metro" | "vlt",
  fareCents: number,
  headwaySeconds: number,
  stopIds: readonly string[],
  durations: readonly number[],
): CompactPattern[] {
  const forward = stopIndices(stopIds);
  const reverse = [...forward].reverse();
  const reverseDurations = [...durations].reverse();
  return [
    {
      id: `${idBase}:0`,
      line,
      mode,
      fareCents,
      headwaySeconds,
      stops: forward,
      durations,
    },
    {
      id: `${idBase}:1`,
      line,
      mode,
      fareCents,
      headwaySeconds,
      stops: reverse,
      durations: reverseDurations,
    },
  ];
}

const METRO_L1_L4_STOPS = [
  "METRO_URUGUAI",
  "METRO_SAENS_PENA",
  "METRO_SAO_FRANCISCO_XAVIER",
  "METRO_AFONSO_PENA",
  "METRO_ESTACIO",
  "METRO_PRACA_ONZE",
  "METRO_CENTRAL",
  "METRO_PRESIDENTE_VARGAS",
  "METRO_URUGUAIANA",
  "METRO_CARIOCA",
  "METRO_CINELANDIA",
  "METRO_GLORIA",
  "METRO_CATETE",
  "METRO_LARGO_DO_MACHADO",
  "METRO_FLAMENGO",
  "METRO_BOTAFOGO",
  "METRO_CARDEAL_ARCOVERDE",
  "METRO_SIQUEIRA_CAMPOS",
  "METRO_CANTAGALO",
  "METRO_GENERAL_OSORIO",
  "METRO_NOSSA_SRA_DA_PAZ",
  "METRO_JARDIM_DE_ALAH",
  "METRO_ANTERO_DE_QUENTAL",
  "METRO_SAO_CONRADO",
  "METRO_JARDIM_OCEANICO",
];

const METRO_L1_L4_DURATIONS = [
  120, 120, 100, 150, 110, 120, 90, 90, 100, 100, 120, 100, 100, 110, 150, 160, 110, 130, 120,
  120, 110, 120, 240, 300,
];

const METRO_L2_STOPS = [
  "METRO_PAVUNA",
  "METRO_COELHO_NETO",
  "METRO_IRAJA",
  "METRO_VICENTE_DE_CARVALHO",
  "METRO_INHAUMA",
  "METRO_DEL_CASTILHO",
  "METRO_MARIA_DA_GRACA",
  "METRO_TRIAGEM",
  "METRO_MARACANA",
  "METRO_SAO_CRISTOVAO",
  "METRO_CIDADE_NOVA",
  "METRO_CENTRAL",
  "METRO_PRESIDENTE_VARGAS",
  "METRO_URUGUAIANA",
  "METRO_CARIOCA",
  "METRO_CINELANDIA",
  "METRO_GLORIA",
  "METRO_CATETE",
  "METRO_LARGO_DO_MACHADO",
  "METRO_FLAMENGO",
  "METRO_BOTAFOGO",
];

const METRO_L2_DURATIONS = [
  240, 180, 120, 210, 120, 120, 180, 150, 120, 150, 150, 90, 90, 100, 100, 120, 100, 100, 110, 150,
];

const VLT_L1_STOPS = [
  "VLT_GENTILEZA",
  "VLT_RODOVIARIA",
  "VLT_AQUARIO",
  "VLT_PARADA_DOS_NAVIOS",
  "VLT_PARADA_DOS_MUSEUS",
  "VLT_SAO_BENTO",
  "VLT_CANDELARIA",
  "VLT_SETE_DE_SETEMBRO",
  "VLT_CARIOCA",
  "VLT_CINELANDIA",
  "VLT_ANTONIO_CARLOS",
  "VLT_SANTOS_DUMONT",
];

const VLT_L1_DURATIONS = [90, 150, 110, 100, 90, 90, 90, 80, 100, 110, 90];

const VLT_L2_STOPS = [
  "VLT_PRAIA_FORMOSA",
  "VLT_CENTRAL",
  "VLT_SAARA",
  "VLT_TIRADENTES",
  "VLT_COLOMBO",
  "VLT_PRACA_XV",
];

const VLT_L2_DURATIONS = [180, 110, 100, 110, 100];

const VLT_L3_STOPS = [
  "VLT_CENTRAL",
  "VLT_SAARA",
  "VLT_CANDELARIA",
  "VLT_SETE_DE_SETEMBRO",
  "VLT_CARIOCA",
  "VLT_CINELANDIA",
  "VLT_ANTONIO_CARLOS",
  "VLT_SANTOS_DUMONT",
];

const VLT_L3_DURATIONS = [110, 120, 90, 80, 100, 110, 90];

export const RIO_METRO_VLT_DATASET: CompactTransitDataset = {
  version: 1,
  source: "MetrôRio (L1/L2/L4) + VLT Carioca (L1/L2/L3)",
  stops: STOPS,
  patterns: [
    ...makeBidirectionalPatterns(
      "METRO_L1_L4",
      "Metrô L1/L4",
      "metro",
      METRO_FARE_CENTS,
      METRO_HEADWAY_SECONDS,
      METRO_L1_L4_STOPS,
      METRO_L1_L4_DURATIONS,
    ),
    ...makeBidirectionalPatterns(
      "METRO_L2",
      "Metrô L2",
      "metro",
      METRO_FARE_CENTS,
      METRO_HEADWAY_SECONDS,
      METRO_L2_STOPS,
      METRO_L2_DURATIONS,
    ),
    ...makeBidirectionalPatterns(
      "VLT_L1",
      "VLT L1",
      "vlt",
      VLT_FARE_CENTS,
      VLT_HEADWAY_SECONDS,
      VLT_L1_STOPS,
      VLT_L1_DURATIONS,
    ),
    ...makeBidirectionalPatterns(
      "VLT_L2",
      "VLT L2",
      "vlt",
      VLT_FARE_CENTS,
      VLT_HEADWAY_SECONDS,
      VLT_L2_STOPS,
      VLT_L2_DURATIONS,
    ),
    ...makeBidirectionalPatterns(
      "VLT_L3",
      "VLT L3",
      "vlt",
      VLT_FARE_CENTS,
      VLT_HEADWAY_SECONDS,
      VLT_L3_STOPS,
      VLT_L3_DURATIONS,
    ),
  ],
};
