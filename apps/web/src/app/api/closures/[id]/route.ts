import { NextResponse } from "next/server";
import { getClosureStore } from "@/signals";
import { requireGestor } from "../gestor-auth";
import { storeUnavailable } from "../store-unavailable";

export const dynamic = "force-dynamic";

/** Encerra uma interdição; o roteamento volta a usar os trechos no próximo pedido. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = requireGestor(request);
  if (denied) return denied;

  const { id } = await params;
  let removed: boolean;
  try {
    removed = await getClosureStore().remove(id);
  } catch (error) {
    return storeUnavailable("remover", error);
  }
  return removed
    ? new NextResponse(null, { status: 204 })
    : NextResponse.json({ error: `Interdição ${id} não encontrada` }, { status: 404 });
}
