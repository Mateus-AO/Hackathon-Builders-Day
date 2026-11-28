import type { Place } from "@/domain/types";
import { getDefaultRioGraph } from "@/lib/routing";

/**
 * Gazetteer of well-known Rio places, each placed next to a transit access point
 * (metro, BRT, VLT or a main bus corridor), plus exact lookup of metro/VLT/BRT stations.
 */

type GazetteerEntry = {
  readonly name: string;
  readonly lat: number;
  readonly lng: number;
  readonly aliases: readonly string[];
};

export const RIO_PLACES: readonly GazetteerEntry[] = [
  // Zona Sul
  { name: "Copacabana", lat: -22.9671, lng: -43.1866, aliases: ["copacabana", "copa", "praia de copacabana"] },
  { name: "Leme", lat: -22.9628, lng: -43.1662, aliases: ["leme", "praia do leme"] },
  { name: "Arpoador", lat: -22.9855, lng: -43.1935, aliases: ["arpoador", "pedra do arpoador"] },
  { name: "Ipanema", lat: -22.9838, lng: -43.2068, aliases: ["ipanema", "praia de ipanema"] },
  { name: "Leblon", lat: -22.9847, lng: -43.2233, aliases: ["leblon", "praia do leblon", "shopping leblon"] },
  { name: "Lagoa", lat: -22.9757, lng: -43.2005, aliases: ["lagoa", "lagoa rodrigo de freitas"] },
  { name: "Jardim Botânico", lat: -22.9675, lng: -43.2232, aliases: ["jardim botanico", "jb"] },
  { name: "Gávea", lat: -22.9772, lng: -43.2292, aliases: ["gavea", "puc", "puc rio", "praca santos dumont"] },
  { name: "Humaitá", lat: -22.9555, lng: -43.1966, aliases: ["humaita"] },
  { name: "Botafogo", lat: -22.9513, lng: -43.1838, aliases: ["botafogo", "praia de botafogo", "botafogo praia shopping"] },
  { name: "Shopping Rio Sul", lat: -22.9566, lng: -43.1772, aliases: ["rio sul", "shopping rio sul"] },
  { name: "Urca / Pão de Açúcar", lat: -22.9547, lng: -43.1654, aliases: ["urca", "pao de acucar", "bondinho", "bondinho do pao de acucar", "praia vermelha"] },
  { name: "Flamengo", lat: -22.9376, lng: -43.1789, aliases: ["flamengo", "praia do flamengo", "aterro do flamengo", "aterro"] },
  { name: "Largo do Machado", lat: -22.9311, lng: -43.1779, aliases: ["largo do machado"] },
  { name: "Laranjeiras", lat: -22.9335, lng: -43.1840, aliases: ["laranjeiras"] },
  { name: "Cristo Redentor (Trem do Corcovado)", lat: -22.9406, lng: -43.1978, aliases: ["cristo", "cristo redentor", "corcovado", "trem do corcovado", "cosme velho"] },
  { name: "Catete", lat: -22.9258, lng: -43.1766, aliases: ["catete", "palacio do catete", "museu da republica"] },
  { name: "Glória", lat: -22.9200, lng: -43.1767, aliases: ["gloria", "outeiro da gloria"] },
  { name: "Santa Teresa", lat: -22.9216, lng: -43.1860, aliases: ["santa teresa", "largo do guimaraes"] },
  { name: "São Conrado", lat: -22.9990, lng: -43.2695, aliases: ["sao conrado", "praia de sao conrado", "fashion mall"] },
  { name: "Rocinha", lat: -22.9928, lng: -43.2524, aliases: ["rocinha"] },

  // Centro e região portuária
  { name: "Centro", lat: -22.9068, lng: -43.1776, aliases: ["centro", "centro do rio", "centro da cidade", "avenida rio branco", "rio branco"] },
  { name: "Lapa", lat: -22.9132, lng: -43.1795, aliases: ["lapa", "arcos da lapa", "escadaria selaron"] },
  { name: "Cinelândia", lat: -22.9112, lng: -43.1753, aliases: ["cinelandia", "theatro municipal", "teatro municipal"] },
  { name: "Largo da Carioca", lat: -22.9073, lng: -43.1778, aliases: ["carioca", "largo da carioca"] },
  { name: "Praça XV", lat: -22.9032, lng: -43.1732, aliases: ["praca xv", "praca 15", "praca quinze", "praca xv de novembro", "barcas", "estacao das barcas"] },
  { name: "Candelária", lat: -22.9010, lng: -43.1785, aliases: ["candelaria", "igreja da candelaria"] },
  { name: "Saara / Uruguaiana", lat: -22.9033, lng: -43.1815, aliases: ["saara", "uruguaiana", "camelodromo"] },
  { name: "Central do Brasil", lat: -22.9039, lng: -43.1916, aliases: ["central do brasil", "central", "estacao central"] },
  { name: "Cidade Nova", lat: -22.9087, lng: -43.2063, aliases: ["cidade nova", "prefeitura do rio", "centro administrativo"] },
  { name: "Estácio", lat: -22.9133, lng: -43.2064, aliases: ["estacio"] },
  { name: "Sambódromo", lat: -22.9110, lng: -43.1965, aliases: ["sambodromo", "marques de sapucai", "sapucai"] },
  { name: "Aeroporto Santos Dumont", lat: -22.9105, lng: -43.1680, aliases: ["santos dumont", "aeroporto santos dumont", "sdu"] },
  { name: "Museu do Amanhã / Praça Mauá", lat: -22.8955, lng: -43.1810, aliases: ["museu do amanha", "praca maua", "museu de arte do rio"] },
  { name: "Boulevard Olímpico", lat: -22.8961, lng: -43.1869, aliases: ["boulevard olimpico", "orla conde", "porto maravilha"] },
  { name: "AquaRio", lat: -22.8935, lng: -43.1924, aliases: ["aquario", "aquario do rio", "aquario carioca"] },
  { name: "Gamboa", lat: -22.8975, lng: -43.1950, aliases: ["gamboa", "cidade do samba", "pedra do sal"] },
  { name: "Rodoviária Novo Rio", lat: -22.8994, lng: -43.2085, aliases: ["rodoviaria", "rodoviaria novo rio", "novo rio", "rodoviaria do rio"] },

  // Zona Norte
  { name: "Praça da Bandeira", lat: -22.9114, lng: -43.2135, aliases: ["praca da bandeira"] },
  { name: "Tijuca", lat: -22.9240, lng: -43.2323, aliases: ["tijuca", "shopping tijuca"] },
  { name: "Praça Saens Peña", lat: -22.9245, lng: -43.2325, aliases: ["saens pena", "praca saens pena"] },
  { name: "Estádio do Maracanã", lat: -22.9110, lng: -43.2310, aliases: ["maracana", "maraca", "estadio do maracana", "estadio maracana"] },
  { name: "UERJ", lat: -22.9116, lng: -43.2370, aliases: ["uerj"] },
  { name: "Vila Isabel", lat: -22.9162, lng: -43.2486, aliases: ["vila isabel", "boulevard 28 de setembro"] },
  { name: "Grajaú", lat: -22.9225, lng: -43.2585, aliases: ["grajau"] },
  { name: "São Cristóvão", lat: -22.9096, lng: -43.2219, aliases: ["sao cristovao", "feira de sao cristovao", "feira dos paraibas"] },
  { name: "Quinta da Boa Vista", lat: -22.9062, lng: -43.2226, aliases: ["quinta da boa vista", "museu nacional", "zoologico", "bioparque"] },
  { name: "Benfica", lat: -22.8916, lng: -43.2403, aliases: ["benfica", "largo de benfica"] },
  { name: "Maré", lat: -22.8586, lng: -43.2445, aliases: ["mare", "complexo da mare", "nova holanda"] },
  { name: "Cidade Universitária (UFRJ Fundão)", lat: -22.8600, lng: -43.2290, aliases: ["cidade universitaria", "fundao", "ilha do fundao", "ufrj", "ufrj fundao"] },
  { name: "Bonsucesso", lat: -22.8672, lng: -43.2556, aliases: ["bonsucesso"] },
  { name: "Ramos", lat: -22.8548, lng: -43.2602, aliases: ["ramos", "piscinao de ramos"] },
  { name: "Penha", lat: -22.8404, lng: -43.2778, aliases: ["penha", "igreja da penha"] },
  { name: "Méier", lat: -22.9020, lng: -43.2785, aliases: ["meier"] },
  { name: "Engenho de Dentro (Estádio Nilton Santos)", lat: -22.8935, lng: -43.2930, aliases: ["engenho de dentro", "engenhao", "estadio nilton santos", "nilton santos"] },
  { name: "Del Castilho / Nova América", lat: -22.8790, lng: -43.2716, aliases: ["del castilho", "nova america", "shopping nova america"] },
  { name: "NorteShopping", lat: -22.8866, lng: -43.2840, aliases: ["norte shopping", "norteshopping"] },
  { name: "Madureira", lat: -22.8779, lng: -43.3372, aliases: ["madureira", "mercadao de madureira", "parque madureira"] },
  { name: "Cascadura", lat: -22.8826, lng: -43.3275, aliases: ["cascadura"] },
  { name: "Irajá", lat: -22.8478, lng: -43.3238, aliases: ["iraja"] },
  { name: "Pavuna", lat: -22.8069, lng: -43.3649, aliases: ["pavuna"] },
  { name: "Ilha do Governador", lat: -22.8090, lng: -43.1840, aliases: ["ilha do governador", "ilha", "cacuia"] },
  { name: "Aeroporto do Galeão", lat: -22.8130, lng: -43.2490, aliases: ["galeao", "aeroporto do galeao", "aeroporto internacional", "tom jobim", "aeroporto tom jobim", "gig"] },

  // Zona Oeste
  { name: "Barra da Tijuca", lat: -22.9999, lng: -43.3590, aliases: ["barra da tijuca", "barra", "barrashopping", "barra shopping"] },
  { name: "Jardim Oceânico", lat: -23.0069, lng: -43.3108, aliases: ["jardim oceanico"] },
  { name: "Terminal Alvorada", lat: -23.0011, lng: -43.3660, aliases: ["alvorada", "terminal alvorada", "cidade das artes"] },
  { name: "Parque Olímpico", lat: -22.9730, lng: -43.3940, aliases: ["parque olimpico", "centro olimpico", "riocentro", "rio centro"] },
  { name: "Recreio dos Bandeirantes", lat: -23.0160, lng: -43.4660, aliases: ["recreio", "recreio dos bandeirantes", "praia do recreio"] },
  { name: "Jacarepaguá", lat: -22.9155, lng: -43.3610, aliases: ["jacarepagua", "largo do tanque", "tanque"] },
  { name: "Freguesia", lat: -22.9410, lng: -43.3420, aliases: ["freguesia", "freguesia de jacarepagua"] },
  { name: "Taquara", lat: -22.9236, lng: -43.3743, aliases: ["taquara"] },
  { name: "Deodoro", lat: -22.8540, lng: -43.3840, aliases: ["deodoro"] },
  { name: "Realengo", lat: -22.8749, lng: -43.4286, aliases: ["realengo"] },
  { name: "Bangu", lat: -22.8753, lng: -43.4654, aliases: ["bangu", "bangu shopping"] },
  { name: "Campo Grande", lat: -22.9022, lng: -43.5590, aliases: ["campo grande"] },
  { name: "Santa Cruz", lat: -22.9155, lng: -43.6840, aliases: ["santa cruz"] },
];

const LEADING_NOISE = new Set([
  "o", "a", "os", "as", "the", "de", "da", "do", "dos", "das", "no", "na", "nos", "nas", "em",
  "ao", "para", "pra", "pro", "ate", "estacao", "metro", "vlt", "brt", "terminal", "trem", "bairro",
]);

/** Lowercase, no accents, no punctuation, single spaces. */
export function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** `normalizeText` plus dropping leading articles, prepositions and "estação"/"metrô"/"praia de". */
function normalizePlacePhrase(text: string): string {
  const words = normalizeText(text).split(" ").filter(Boolean);
  let start = 0;
  while (start < words.length - 1) {
    const word = words[start]!;
    const next = words[start + 1]!;
    if (LEADING_NOISE.has(word)) {
      start++;
    } else if (word === "praia" && ["de", "do", "da", "dos", "das"].includes(next)) {
      start += 2;
    } else {
      break;
    }
  }
  return words.slice(start).join(" ");
}

function toPlace(name: string, lat: number, lng: number): Place {
  return { name, location: { lat, lng } };
}

const curatedByAlias = new Map<string, Place>();
for (const entry of RIO_PLACES) {
  const place = toPlace(entry.name, entry.lat, entry.lng);
  for (const alias of [entry.name, ...entry.aliases]) {
    const key = normalizePlacePhrase(alias);
    if (key && !curatedByAlias.has(key)) curatedByAlias.set(key, place);
  }
}
const curatedAliasesLongestFirst = [...curatedByAlias.keys()].sort((a, b) => b.length - a.length);

const STATION_PREFIX = /^(Metrô|VLT|Estação) /;

let stationsByAlias: Map<string, Place> | undefined;

/** Metro, VLT and BRT stations of the routing graph, keyed by every normalized name variant. */
function getStationsByAlias(): Map<string, Place> {
  if (stationsByAlias) return stationsByAlias;
  const grouped = new Map<string, { lat: number; lng: number; count: number }>();
  for (const stop of getDefaultRioGraph().stops) {
    if (!STATION_PREFIX.test(stop.name)) continue;
    const baseName = stop.name.split(" :: ")[0]!.trim();
    const group = grouped.get(baseName) ?? { lat: 0, lng: 0, count: 0 };
    group.lat += stop.location.lat;
    group.lng += stop.location.lng;
    group.count++;
    grouped.set(baseName, group);
  }

  stationsByAlias = new Map();
  for (const [baseName, group] of grouped) {
    const place = toPlace(baseName, group.lat / group.count, group.lng / group.count);
    const withoutParens = baseName.replace(/\(.*?\)/g, " ");
    const variants = [withoutParens, ...withoutParens.replace(STATION_PREFIX, "").split("/")];
    for (const variant of variants) {
      const key = normalizePlacePhrase(variant);
      if (key && !stationsByAlias.has(key)) stationsByAlias.set(key, place);
    }
  }
  return stationsByAlias;
}

/**
 * Resolves a free-text place phrase ("o Maracanã", "estação Cardeal Arcoverde", "copa").
 * Order: exact curated alias, exact station name, then the longest curated alias contained
 * as whole words in the phrase.
 */
export function resolvePlace(phrase: string): Place | undefined {
  const key = normalizePlacePhrase(phrase);
  if (!key) return undefined;

  const exact = curatedByAlias.get(key) ?? getStationsByAlias().get(key);
  if (exact) return exact;

  const padded = ` ${key} `;
  const alias = curatedAliasesLongestFirst.find((candidate) => padded.includes(` ${candidate} `));
  return alias ? curatedByAlias.get(alias) : undefined;
}
