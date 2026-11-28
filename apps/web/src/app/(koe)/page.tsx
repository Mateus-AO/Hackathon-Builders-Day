import Link from "next/link";
import { redirect } from "next/navigation";
import { InicioPage } from "../koe/pages";
import { parseRouteLink } from "../koe/route-link";

/** O bot do WhatsApp manda `/?from=<lat>,<lng>&to=...`: segue no servidor para a busca com esse trajeto. */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) {
    for (const one of [v ?? []].flat()) params.append(k, one);
  }
  if (parseRouteLink(params)) redirect(`/rotas?${params}`);
  return (
    <>
      <InicioPage />
      {/* Abaixo do app; o padding inferior deixa o link acima da barra fixa do celular. */}
      <p style={{ margin: 0, padding: "16px 16px 104px", textAlign: "center", fontSize: 14 }}>
        <Link href="/gestor" style={{ color: "var(--koe-text-3)", fontWeight: 600 }}>
          Modo Gestor Público →
        </Link>
      </p>
    </>
  );
}
