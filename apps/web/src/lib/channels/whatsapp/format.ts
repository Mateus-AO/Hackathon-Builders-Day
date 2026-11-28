import type { LatLng, RankCategory, RankedRoute, RouteRequest, RouteSegment } from "@/domain/types";
import type { RoutingResult } from "@/lib/routing";

const CATEGORY_LABEL: Record<RankCategory, { icon: string; label: string }> = {
  fastest: { icon: "⚡", label: "mais rápida" },
  cheapest: { icon: "💰", label: "mais barata" },
  safest: { icon: "🛡️", label: "mais segura" },
};

const MODE_ICON = { bus: "🚌", metro: "🚇", vlt: "🚊", walk: "🚶" } as const;

function minutes(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

function reais(cents: number): string {
  return cents === 0 ? "grátis" : `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function stationName(name: string): string {
  return name.replace(/^(Metrô|VLT)\s+/, "");
}

type Leg = { mode: RouteSegment["mode"]; line?: string; from: string; to: string; durationSeconds: number };

/** Junta os trechos seguidos do mesmo modo e linha em uma perna da viagem. */
function toLegs(segments: readonly RouteSegment[]): Leg[] {
  const legs: Leg[] = [];
  for (const seg of segments) {
    const line = seg.mode === "walk" ? undefined : seg.line;
    const last = legs.at(-1);
    if (last && last.mode === seg.mode && last.line === line) {
      last.to = seg.to.name ?? last.to;
      last.durationSeconds += seg.durationSeconds;
      continue;
    }
    legs.push({
      mode: seg.mode,
      line,
      from: seg.from.name ?? "",
      to: seg.to.name ?? "",
      durationSeconds: seg.durationSeconds,
    });
  }
  return legs;
}

function describeLeg(leg: Leg): string {
  if (leg.mode === "walk") return `${MODE_ICON.walk} ${minutes(leg.durationSeconds)}`;
  const line = leg.mode === "bus" ? `Ônibus ${leg.line}` : leg.line;
  return `${MODE_ICON[leg.mode]} ${line} (${stationName(leg.from)} → ${stationName(leg.to)})`;
}

/** Uma rota que ganha várias categorias aparece uma vez só, com as categorias juntas. */
function groupById(routes: readonly RankedRoute[]): { route: RankedRoute; categories: RankCategory[]; reasons: string[] }[] {
  const groups = new Map<string, { route: RankedRoute; categories: RankCategory[]; reasons: string[] }>();
  for (const route of routes) {
    const group = groups.get(route.id);
    if (group) {
      group.categories.push(route.category);
      group.reasons.push(...route.reasons.filter((r) => !group.reasons.includes(r)));
    } else {
      groups.set(route.id, { route, categories: [route.category], reasons: [...route.reasons] });
    }
  }
  return [...groups.values()];
}

const coord = (p: LatLng) => `${p.lat},${p.lng}`;

/** Link para o mapa interativo do app web com a mesma busca. */
export function mapLink(appUrl: string, request: RouteRequest): string {
  const params = new URLSearchParams({ from: coord(request.origin.location), to: coord(request.destination.location) });
  if (request.origin.name) params.set("fromName", request.origin.name);
  if (request.destination.name) params.set("toName", request.destination.name);
  return `${appUrl}/?${params.toString().replace(/%2C/g, ",")}`;
}

export function formatRoutesMessage(
  intro: string,
  request: RouteRequest,
  result: RoutingResult,
  appUrl: string,
): string {
  const blocks = [intro];
  for (const { route, categories, reasons } of groupById(result.routes)) {
    const icons = categories.map((c) => CATEGORY_LABEL[c].icon).join("");
    const labels = capitalize(categories.map((c) => CATEGORY_LABEL[c].label).join(" e "));
    blocks.push(
      [
        `${icons} *${labels}* · ${minutes(route.durationSeconds)} · ${reais(route.fareCents)}`,
        toLegs(route.segments).map(describeLeg).join(" → "),
        ...reasons.map((r) => `• _${r}_`),
      ].join("\n"),
    );
  }
  if (result.signalSource === "stub") {
    blocks.push("⚠️ Alertas e riscos simulados (dados de exemplo).");
  }
  blocks.push(`🗺️ Ver no mapa: ${mapLink(appUrl, request)}`);
  return blocks.join("\n\n");
}

export const MEDIA_NOT_SUPPORTED =
  "Por enquanto eu só entendo texto e localização 📍. Escreva, por exemplo: *de Copacabana para o Maracanã*.";

export const AGENT_FAILED = "Desculpa, tive um problema para montar sua rota agora. Tenta de novo em instantes 🙏";

export type ProactiveAlert = { title: string; message: string };

export function formatProactiveAlert(alert: ProactiveAlert, appUrl: string): string {
  return [
    "🚨 *Alerta de mobilidade — Prefeitura do Rio*",
    `*${alert.title.trim()}*`,
    alert.message.trim(),
    `As rotas já levam este alerta em conta. Peça uma rota aqui ou veja o mapa: ${appUrl}`,
  ].join("\n\n");
}
