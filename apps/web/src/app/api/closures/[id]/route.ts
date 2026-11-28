import { NextResponse } from "next/server";
import { getClosureStore } from "@/signals";

export const dynamic = "force-dynamic";

// Sem autenticação por enquanto: demo do hackathon.

/** Encerra uma interdição; o roteamento volta a usar os trechos no próximo pedido. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let removed: boolean;
  try {
    removed = await getClosureStore().remove(id);
  } catch (error) {
    console.error("Falha ao remover interdição", error);
    return NextResponse.json({ error: "Armazenamento de interdições indisponível" }, { status: 503 });
  }
  return removed
    ? new NextResponse(null, { status: 204 })
    : NextResponse.json({ error: `Interdição ${id} não encontrada` }, { status: 404 });
}
