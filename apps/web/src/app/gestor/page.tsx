import type { Metadata } from "next";
import { getReplay, REPLAY_LINES } from "@/lib/events/replay";
import { GestorApp, type LineStop, type MapShape } from "./gestor-app";
import "./gestor.css";

export const metadata: Metadata = {
  title: "koé · Gestor Público",
  description: "Painel da Prefeitura do Rio: triagem de eventos com IA, avisos e interdições.",
};

/** Traçados das linhas do replay, com 1 ponto a cada 8, para o mapa do painel. */
function shapes(): MapShape[] {
  return REPLAY_LINES.flatMap((line) => {
    const replay = getReplay(line);
    if (!replay) return [];
    return Object.values(replay.shapes).map((s) => ({
      line,
      headsign: s.headsign,
      points: s.points.filter((_, i, all) => i % 8 === 0 || i === all.length - 1).map(([lat, lng]) => [lat ?? 0, lng ?? 0] as [number, number]),
    }));
  });
}

/** Pontos de cada linha (sentido do primeiro traçado), para o cadastro manual e as previsões. */
function stops(): LineStop[] {
  return REPLAY_LINES.flatMap((line) => {
    const first = Object.values(getReplay(line)?.shapes ?? {})[0];
    return (first?.stops ?? []).map(([id, name, lat, lng]) => ({
      line,
      id: String(id),
      name: String(name).replace(/^Ponto Final:\s*/, "").split(" :: ")[0] ?? String(name),
      location: { lat: Number(lat), lng: Number(lng) },
    }));
  });
}

export default function GestorPage() {
  return <GestorApp shapes={shapes()} stops={stops()} />;
}
