import type { LatLng } from "@/domain/types";

/** Mesma caixa do servidor (`src/lib/chat/places.ts`), sem puxar o grafo para o navegador. */
export function isInRio({ lat, lng }: LatLng): boolean {
  return lat >= -23.09 && lat <= -22.74 && lng >= -43.8 && lng <= -43.09;
}
