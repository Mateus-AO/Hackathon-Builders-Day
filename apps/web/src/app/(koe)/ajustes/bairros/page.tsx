import type { Metadata } from "next";
import { BairrosPage } from "../../../koe/pages";

export const metadata: Metadata = { title: "Bairros · koé" };

export default function Page() {
  return <BairrosPage />;
}
