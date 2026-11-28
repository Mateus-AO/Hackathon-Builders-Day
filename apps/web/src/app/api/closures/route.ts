import { NextResponse } from "next/server";
import { ClosureValidationError, getClosureStore, parseNewClosure } from "@/signals";

export const dynamic = "force-dynamic";

// Sem autenticação por enquanto: demo do hackathon.

const STORE_UNAVAILABLE = { error: "Armazenamento de interdições indisponível" };

/** Interdições cadastradas, ativas ou agendadas. */
export async function GET() {
  try {
    return NextResponse.json({ closures: await getClosureStore().list() });
  } catch (error) {
    console.error("Falha ao listar interdições", error);
    return NextResponse.json(STORE_UNAVAILABLE, { status: 503 });
  }
}

/** Gestor Público aprova uma interdição; vale para o roteamento já no próximo pedido. */
export async function POST(request: Request) {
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
    console.error("Falha ao salvar interdição", error);
    return NextResponse.json(STORE_UNAVAILABLE, { status: 503 });
  }
}
