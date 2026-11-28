import type { Closure, NewClosure } from "@/domain/types";

/** Interdições ativas, compartilhadas entre a API do Gestor Público e o roteamento. */
export type ClosureStore = {
  list(): Promise<Closure[]>;
  add(closure: NewClosure): Promise<Closure>;
  /** `false` se não havia interdição com esse `id`. */
  remove(id: string): Promise<boolean>;
};

export function createMemoryClosureStore(): ClosureStore {
  const closures = new Map<string, Closure>();
  return {
    async list() {
      return [...closures.values()];
    },
    async add(input) {
      const closure: Closure = { ...input, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
      closures.set(closure.id, closure);
      return closure;
    },
    async remove(id) {
      return closures.delete(id);
    },
  };
}

// Um por processo: em dev, a API do Gestor Público e o roteamento enxergam o mesmo store.
let processStore: ClosureStore | undefined;

/**
 * Store das interdições do deploy. Sem Redis configurado, fica em memória e só vale
 * na instância que recebeu a aprovação.
 */
export function getClosureStore(_env: Record<string, string | undefined> = process.env): ClosureStore {
  processStore ??= createMemoryClosureStore();
  return processStore;
}
