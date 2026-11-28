import type { Metadata } from "next";
import { Suspense } from "react";
import { RotasPage } from "../../koe/pages";

export const metadata: Metadata = { title: "Buscar rota · koé" };

export default function Page() {
  return (
    <Suspense>
      <RotasPage />
    </Suspense>
  );
}
