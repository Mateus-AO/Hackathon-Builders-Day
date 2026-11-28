import type { LatLng, Place } from "@/domain/types";
import { isInRio } from "./use-chat";

export type DeepLinkRoute = {
  origin: Place;
  destination: Place;
};

const MAX_NAME_LEN = 120;

function parseCoord(raw: string | null): LatLng | null {
  if (!raw) return null;
  const parts = raw.split(",");
  if (parts.length !== 2) return null;
  const lat = Number(parts[0]!.trim());
  const lng = Number(parts[1]!.trim());
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const point = { lat, lng };
  return isInRio(point) ? point : null;
}

function cleanName(raw: string | null): string | undefined {
  const trimmed = raw?.trim().slice(0, MAX_NAME_LEN);
  return trimmed || undefined;
}

/**
 * Lê o deep link gerado pelo bot do WhatsApp (`mapLink` em `lib/channels/whatsapp/format.ts`):
 * `/?from=<lat>,<lng>&to=<lat>,<lng>&fromName=<...>&toName=<...>`.
 */
export function parseRouteLink(search: string | URLSearchParams): DeepLinkRoute | null {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const originLoc = parseCoord(params.get("from"));
  const destLoc = parseCoord(params.get("to"));
  if (!originLoc || !destLoc) return null;
  const fromName = cleanName(params.get("fromName"));
  const toName = cleanName(params.get("toName"));
  return {
    origin: fromName ? { location: originLoc, name: fromName } : { location: originLoc },
    destination: toName ? { location: destLoc, name: toName } : { location: destLoc },
  };
}
