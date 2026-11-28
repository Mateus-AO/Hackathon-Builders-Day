import { NextResponse } from "next/server";
import { getDefaultGeocoder } from "@/lib/chat/geocode";
import { requireGestor } from "../../closures/gestor-auth";

export const dynamic = "force-dynamic";

/** Busca um endereço no Rio (OpenStreetMap), só para quem entrou no painel, para o operador marcar o local de uma interdição. */
export async function GET(request: Request) {
  const denied = requireGestor(request);
  if (denied) return denied;
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 3 || q.length > 120) return NextResponse.json({ error: "Busca precisa de 3 a 120 caracteres" }, { status: 400 });
  try {
    const place = await getDefaultGeocoder()(q);
    return place ? NextResponse.json({ place }) : NextResponse.json({ error: "Endereço não encontrado no Rio" }, { status: 404 });
  } catch {
    return NextResponse.json({ error: "Busca de endereço indisponível agora" }, { status: 503 });
  }
}
