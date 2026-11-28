import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { readSessionValue, SESSION_COOKIE } from "@/lib/gestor/session";
import { getReplay, REPLAY_LINES } from "@/lib/events/replay";
import { GestorApp, type PlaceOption } from "./gestor-app";
import { RIO_PRESETS } from "./format";
import "./gestor.css";

export const metadata: Metadata = {
  title: "koé · Gestor Público",
  description: "Eventos detectados no GPS, triagem por IA, decisão do operador e interdições que mudam o roteamento.",
};

/** Lugares para a busca de local: atalhos do centro e os pontos das linhas do replay. */
function places(): PlaceOption[] {
  const seen = new Set<string>();
  const out: PlaceOption[] = RIO_PRESETS.map((p) => ({ name: p.label, detail: "Lugar conhecido", location: p.location }));
  for (const line of REPLAY_LINES) {
    for (const shape of Object.values(getReplay(line)?.shapes ?? {})) {
      for (const [, rawName, lat, lng] of shape.stops) {
        const name = String(rawName).replace(/^Ponto Final:\s*/, "").split(" :: ")[0]?.trim() ?? "";
        const key = `${name}|${line}`;
        if (!name || seen.has(key)) continue;
        seen.add(key);
        out.push({ name, detail: `Ponto da linha ${line}`, location: { lat: Number(lat), lng: Number(lng) } });
      }
    }
  }
  return out;
}

export const dynamic = "force-dynamic";

/** Protegida no servidor: sem cookie de sessão válido, vai para /gestor/entrar. */
export default async function GestorPage() {
  const operator = readSessionValue((await cookies()).get(SESSION_COOKIE)?.value);
  if (!operator) redirect("/gestor/entrar");
  return <GestorApp places={places()} operator={operator} />;
}
