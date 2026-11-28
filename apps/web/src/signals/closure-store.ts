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
