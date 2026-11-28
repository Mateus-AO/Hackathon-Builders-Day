import type { Place, RouteRequest } from "@/domain/types";
import { parseRouteLink } from "./route-link";

/** Limite do campo de busca: o mesmo `maxLength` do input. */
const MAX = 500;

type Params = { get(name: string): string | null; toString(): string };

/**
 * A busca que a URL de `/rotas` descreve. `key` identifica a busca para não repeti-la
 * ao voltar para a mesma URL.
 * - `coords`: link do WhatsApp (`from=<lat>,<lng>&to=<lat>,<lng>`), vai direto ao roteamento.
 * - `text`: `q` como foi escrito, ou `from`/`to` em nome de lugar virando a frase que o
 *   passageiro escreveria. A extração continua no servidor.
 */
export type Search = { kind: "coords"; key: string; origin: Place; destination: Place } | { kind: "text"; key: string; text: string };

export function searchFromParams(params: Params): Search | null {
  const link = parseRouteLink(new URLSearchParams(params.toString()));
  if (link) {
    const key = ["from", "to", "fromName", "toName"].map((k) => params.get(k) ?? "").join("|");
    return { kind: "coords", key, ...link };
  }
  const q = params.get("q")?.trim();
  const from = params.get("from")?.trim();
  const to = params.get("to")?.trim();
  const text = (q || (from && to ? `De ${from} para ${to}` : to ? `Quero ir para ${to}` : from ? `Saindo de ${from}` : "")).slice(0, MAX);
  return text ? { kind: "text", key: text, text } : null;
}

/** Serializa origem e destino resolvidos para uma URL de `/rotas` autossuficiente e recarregável. */
export function coordsParamsFromRequest(request: Pick<RouteRequest, "origin" | "destination">): URLSearchParams {
  const next = new URLSearchParams();
  next.set("from", `${request.origin.location.lat},${request.origin.location.lng}`);
  next.set("to", `${request.destination.location.lat},${request.destination.location.lng}`);
  const fromName = request.origin.name?.trim();
  const toName = request.destination.name?.trim();
  if (fromName) next.set("fromName", fromName);
  if (toName) next.set("toName", toName);
  return next;
}
