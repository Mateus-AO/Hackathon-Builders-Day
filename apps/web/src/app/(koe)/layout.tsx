import type { ReactNode } from "react";
import { KoeShell } from "../koe/koe-app";

/** Telas do passageiro: dividem a conversa, as rotas salvas e os ajustes entre páginas. */
export default function KoeLayout({ children }: { children: ReactNode }) {
  return <KoeShell>{children}</KoeShell>;
}
