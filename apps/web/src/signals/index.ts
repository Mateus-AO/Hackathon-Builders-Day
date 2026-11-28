import type { TransitSignalProvider } from "@/domain/types";
import { createHttpTransitSignalProvider } from "./http";
import { RIO_SAMPLE_ZONES } from "./samples";
import { createStubTransitSignalProvider } from "./stub";

export { RIO_SAMPLE_ZONES } from "./samples";
export { createStubTransitSignalProvider, type SampleZone } from "./stub";

/**
 * Ponto de entrada do roteamento: serviço remoto se `TRANSIT_SIGNAL_URL` estiver
 * definida, senão as amostras. Só no servidor, porque lê variável de ambiente.
 */
export function createTransitSignalProvider(
  env: Record<string, string | undefined> = process.env,
): TransitSignalProvider {
  const url = env.TRANSIT_SIGNAL_URL?.trim();
  return url ? createHttpTransitSignalProvider(url) : createStubTransitSignalProvider(RIO_SAMPLE_ZONES);
}
