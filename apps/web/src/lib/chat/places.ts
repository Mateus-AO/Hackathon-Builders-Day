import type { LatLng, Place } from "@/domain/types";
import { getDefaultRioGraph } from "@/lib/routing";

/**
 * Lugares conhecidos do Rio com coordenada fixa (centro aproximado; o roteamento
 * liga ao ponto mais próximo com um trecho a pé). O primeiro nome é o exibido.
 */
const LANDMARKS: readonly { names: readonly string[]; location: LatLng }[] = [
  { names: ["Centro"], location: { lat: -22.9068, lng: -43.1772 } },
  { names: ["Lapa", "Arcos da Lapa"], location: { lat: -22.9132, lng: -43.1797 } },
  { names: ["Central do Brasil", "Central", "Estação Central"], location: { lat: -22.904, lng: -43.191 } },
  { names: ["Praça XV", "Praça 15", "Praca Quinze", "Barcas"], location: { lat: -22.9028, lng: -43.174 } },
  { names: ["Praça Mauá", "Museu do Amanhã", "Boulevard Olímpico"], location: { lat: -22.8955, lng: -43.1805 } },
  { names: ["Cinelândia"], location: { lat: -22.9108, lng: -43.1757 } },
  { names: ["Carioca", "Largo da Carioca"], location: { lat: -22.9068, lng: -43.1777 } },
  { names: ["Cidade Nova"], location: { lat: -22.9105, lng: -43.2045 } },
  { names: ["Sambódromo"], location: { lat: -22.9116, lng: -43.1966 } },
  { names: ["Rodoviária Novo Rio", "Rodoviária"], location: { lat: -22.899, lng: -43.2093 } },
  { names: ["Terminal Gentileza", "Gentileza", "Terminal Intermodal Gentileza", "TIG"], location: { lat: -22.8987, lng: -43.2116 } },
  { names: ["Aeroporto Santos Dumont", "Santos Dumont"], location: { lat: -22.9105, lng: -43.1631 } },
  { names: ["Aeroporto do Galeão", "Galeão", "Aeroporto Internacional"], location: { lat: -22.809, lng: -43.2506 } },
  { names: ["Santa Teresa"], location: { lat: -22.9213, lng: -43.1876 } },
  { names: ["Glória"], location: { lat: -22.92, lng: -43.1755 } },
  { names: ["Catete"], location: { lat: -22.9258, lng: -43.1767 } },
  { names: ["Largo do Machado"], location: { lat: -22.931, lng: -43.178 } },
  { names: ["Flamengo"], location: { lat: -22.933, lng: -43.1757 } },
  { names: ["Laranjeiras"], location: { lat: -22.9364, lng: -43.1876 } },
  { names: ["Botafogo"], location: { lat: -22.9519, lng: -43.1822 } },
  { names: ["Humaitá"], location: { lat: -22.955, lng: -43.199 } },
  { names: ["Urca", "Pão de Açúcar"], location: { lat: -22.949, lng: -43.159 } },
  { names: ["Leme"], location: { lat: -22.963, lng: -43.169 } },
  { names: ["Copacabana"], location: { lat: -22.9711, lng: -43.1822 } },
  { names: ["Ipanema"], location: { lat: -22.9838, lng: -43.2047 } },
  { names: ["Leblon"], location: { lat: -22.9845, lng: -43.2236 } },
  { names: ["Gávea"], location: { lat: -22.979, lng: -43.229 } },
  { names: ["PUC-Rio", "PUC", "PUC Rio"], location: { lat: -22.9790, lng: -43.2330 } },
  { names: ["Jardim Botânico"], location: { lat: -22.966, lng: -43.217 } },
  { names: ["Tijuca", "Saens Peña", "Praça Saens Peña"], location: { lat: -22.9246, lng: -43.2326 } },
  { names: ["Maracanã", "Estádio do Maracanã"], location: { lat: -22.9122, lng: -43.2302 } },
  { names: ["UERJ", "Universidade do Estado do Rio de Janeiro"], location: { lat: -22.9113, lng: -43.2364 } },
  { names: ["Vila Isabel"], location: { lat: -22.916, lng: -43.247 } },
  { names: ["Grajaú"], location: { lat: -22.922, lng: -43.262 } },
  { names: ["São Cristóvão", "Quinta da Boa Vista"], location: { lat: -22.899, lng: -43.223 } },
  { names: ["UFRJ", "Fundão", "Cidade Universitária"], location: { lat: -22.859, lng: -43.229 } },
  { names: ["Méier"], location: { lat: -22.902, lng: -43.2789 } },
  { names: ["Engenho de Dentro", "Estádio Nilton Santos", "Engenhão"], location: { lat: -22.8932, lng: -43.2922 } },
  { names: ["Del Castilho", "Nova América"], location: { lat: -22.88, lng: -43.27 } },
  { names: ["Penha"], location: { lat: -22.842, lng: -43.277 } },
  { names: ["Ilha do Governador"], location: { lat: -22.805, lng: -43.21 } },
  { names: ["Madureira"], location: { lat: -22.873, lng: -43.338 } },
  { names: ["Jacarepaguá"], location: { lat: -22.96, lng: -43.35 } },
  { names: ["Barra da Tijuca", "Barra"], location: { lat: -23.0004, lng: -43.3659 } },
  { names: ["Recreio", "Recreio dos Bandeirantes"], location: { lat: -23.018, lng: -43.463 } },
  { names: ["Bangu"], location: { lat: -22.877, lng: -43.465 } },
  { names: ["Campo Grande"], location: { lat: -22.9035, lng: -43.5615 } },
  { names: ["Santa Cruz"], location: { lat: -22.9167, lng: -43.6837 } },
];

/** Caixa do município do Rio, com folga pequena. Coordenada fora dela é descartada. */
export const RIO_BOUNDS = { south: -23.09, north: -22.74, west: -43.8, east: -43.09 } as const;

export function isInRio({ lat, lng }: LatLng): boolean {
  return lat >= RIO_BOUNDS.south && lat <= RIO_BOUNDS.north && lng >= RIO_BOUNDS.west && lng <= RIO_BOUNDS.east;
}

/** Minúsculas, sem acento, sem pontuação e sem prefixos como "estação" ou "bairro". */
export function normalizePlaceName(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(estacao|bairro|praia de|praia do|praia da|metro|ponto|o|a|os|as)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

let index: Map<string, Place> | undefined;

/** Pontos do GTFS primeiro; os lugares conhecidos sobrescrevem, porque são mais precisos para o passageiro. */
function placeIndex(): Map<string, Place> {
  if (index) return index;
  const built = new Map<string, Place>();
  for (const stop of getDefaultRioGraph().stops) {
    const base = stop.name.replace(/\s*::.*$/, "").trim();
    const displayName = base || stop.name;
    const withoutCode = base.replace(/^[A-Z]+ ?\d*:\s*/, "");
    const withoutMode = withoutCode.replace(/^(?:vlt|metr[oô])\s+/i, "");
    const withoutTerminal = withoutMode.replace(/^terminal(?:\s+intermodal)?\s+/i, "");
    for (const candidate of [withoutCode, withoutMode, withoutTerminal]) {
      const key = normalizePlaceName(candidate);
      if (key.length >= 3 && !built.has(key)) built.set(key, { name: displayName, location: stop.location });
    }
  }
  for (const { names, location } of LANDMARKS) {
    for (const name of names) built.set(normalizePlaceName(name), { name: names[0]!, location });
  }
  index = built;
  return built;
}

/** Até 1 letra trocada, sobrando ou faltando. */
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Acha um lugar pelo nome no dicionário. Aceita um erro de digitação em nomes de 5 letras ou mais. */
export function lookupPlace(name: string): Place | undefined {
  const key = normalizePlaceName(name);
  if (!key) return undefined;
  const places = placeIndex();
  const exact = places.get(key);
  if (exact) return exact;
  if (key.length < 5) return undefined;
  for (const { names, location } of LANDMARKS) {
    if (names.some((n) => withinOneEdit(normalizePlaceName(n), key))) return { name: names[0]!, location };
  }
  return undefined;
}
