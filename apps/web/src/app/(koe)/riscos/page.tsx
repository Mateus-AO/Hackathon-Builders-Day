import type { Metadata } from "next";
import { RiscosPage } from "../../koe/pages";

export const metadata: Metadata = { title: "Riscos e avisos · koé" };

export default function Page() {
  return <RiscosPage />;
}
