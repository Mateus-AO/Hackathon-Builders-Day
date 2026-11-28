import type { ChatStore } from "./store";

export const PER_MINUTE_LIMIT = 10;
export const GATEWAY_CALLS_PER_HOUR = 300;

/** `true` se a chave ainda cabe em 10 pedidos neste minuto. */
export async function allowRequest(store: ChatStore, key: string): Promise<boolean> {
  return (await store.hit(key, 60)) <= PER_MINUTE_LIMIT;
}

/** Teto global do Gateway: passou de 300 chamadas na hora, a cadeia cai para o demo. */
export function gatewayBudget(store: ChatStore): () => Promise<boolean> {
  return async () => (await store.hit("gateway", 3600)) <= GATEWAY_CALLS_PER_HOUR;
}
