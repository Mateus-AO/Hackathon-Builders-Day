import Link from "next/link";
import { Suspense } from "react";
import { InicioPage } from "../koe/pages";

export default function Home() {
  return (
    <>
      <Suspense>
        <InicioPage />
      </Suspense>
      {/* Abaixo do app; o padding inferior deixa o link acima da barra fixa do celular. */}
      <p style={{ margin: 0, padding: "16px 16px 104px", textAlign: "center", fontSize: 14 }}>
        <Link href="/gestor" style={{ color: "var(--koe-text-3)", fontWeight: 600 }}>
          Modo Gestor Público →
        </Link>
      </p>
    </>
  );
}
