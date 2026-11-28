import { NextResponse } from "next/server";
import { parseShortRoute } from "@/lib/short-link";

/** Link curto do WhatsApp (`/r/<código>/<origem>/<destino>`): redireciona para a busca em `/rotas`. */
export function GET(request: Request) {
  const url = new URL(request.url);
  // Lê do caminho cru: os nomes chegam percent-encoded e `parseShortRoute` decodifica uma vez só.
  const route = parseShortRoute(url.pathname.split("/").slice(2));
  if (!route) return NextResponse.redirect(new URL("/", url));
  const { origin, destination } = route;
  const params = new URLSearchParams({
    from: `${origin.location.lat},${origin.location.lng}`,
    to: `${destination.location.lat},${destination.location.lng}`,
  });
  if (origin.name) params.set("fromName", origin.name);
  if (destination.name) params.set("toName", destination.name);
  return NextResponse.redirect(new URL(`/rotas?${params.toString().replace(/%2C/g, ",")}`, url));
}
