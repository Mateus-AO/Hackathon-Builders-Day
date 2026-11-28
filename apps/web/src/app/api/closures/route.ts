import { NextResponse } from "next/server";
import {
  ClosureValidationError,
  filterActiveOrUpcoming,
  getClosureStore,
  parseNewClosure,
} from "@/signals";
import { requireGestor } from "./gestor-auth";
import { storeUnavailable } from "./store-unavailable";

export const dynamic = "force-dynamic";

/** Interdições cadastradas, ativas ou agendadas (expiradas ficam de fora). */
export async function GET() {
  try {
    const closures = filterActiveOrUpcoming(await getClosureStore().list());
    return NextResponse.json({ closures });
  } catch (error) {
    return storeUnavailable("listar", error);
  }
}

/** Gestor Público aprova uma interdição; vale para o roteamento já no próximo pedido. */
export async function POST(request: Request) {
  const denied = requireGestor(request);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Corpo precisa ser JSON válido" }, { status: 400 });
  }

  let input;
  try {
    input = parseNewClosure(body);
  } catch (error) {
    if (error instanceof ClosureValidationError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }

  try {
    return NextResponse.json({ closure: await getClosureStore().add(input) }, { status: 201 });
  } catch (error) {
    return storeUnavailable("salvar", error);
  }
}
