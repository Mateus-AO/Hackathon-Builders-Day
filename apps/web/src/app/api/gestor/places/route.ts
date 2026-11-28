import { NextResponse } from "next/server";
import { getDefaultGeocoder } from "@/lib/chat/geocode";

export const dynamic = "force-dynamic";

/** Busca um endereço no Rio (OpenStreetMap), para o operador marcar o local de uma interdição. */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 3 || q.length > 120) return NextResponse.json({ error: "Busca precisa de 3 a 120 caracteres" }, { status: 400 });
  try {
    const place = await getDefaultGeocoder()(q);
    return place ? NextResponse.json({ place }) : NextResponse.json({ error: "Endereço não encontrado no Rio" }, { status: 404 });
  } catch {
    return NextResponse.json({ error: "Busca de endereço indisponível agora" }, { status: 503 });
  }
}
