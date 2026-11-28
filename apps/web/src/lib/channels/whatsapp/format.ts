import type { ChatResponse, LatLng, RankCategory, RankedRoute, RouteRequest, RouteSegment } from "@/domain/types";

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

type Ride = { mode: RouteSegment["mode"]; line?: string; from: string; to: string; durationSeconds: number };

/** Junta os trechos seguidos do mesmo modo e linha em um único embarque (ou caminhada). */
function toRides(segments: readonly RouteSegment[]): Ride[] {
  const rides: Ride[] = [];
  for (const seg of segments) {
    const line = seg.mode === "walk" ? undefined : seg.line;
    const last = rides.at(-1);
    if (last && last.mode === seg.mode && last.line === line) {
      last.to = seg.to.name ?? last.to;
      last.durationSeconds += seg.durationSeconds;
      continue;
    }
    rides.push({
      mode: seg.mode,
      line,
      from: seg.from.name ?? "",
      to: seg.to.name ?? "",
      durationSeconds: seg.durationSeconds,
    });
  }
  return rides;
}

function describeRide(ride: Ride): string {
  if (ride.mode === "walk") return `${MODE_ICON.walk} ${minutes(ride.durationSeconds)}`;
  const line = ride.mode === "bus" ? `Ônibus ${ride.line}` : ride.line;
  return `${MODE_ICON[ride.mode]} ${line} (${stationName(ride.from)} → ${stationName(ride.to)})`;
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

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function routesMessage(response: ChatResponse & { request: RouteRequest }, appUrl: string): string {
  const { request } = response;
  const from = request.origin.name ?? "sua origem";
  const to = request.destination.name ?? "seu destino";
  const groups = groupById(response.routes);
  const blocks = [`🚦 ${plural(groups.length, "opção", "opções")} de ${from} para ${to}:`];
  for (const { route, categories, reasons } of groups) {
    const icons = categories.map((c) => CATEGORY_LABEL[c].icon).join("");
    const labels = capitalize(categories.map((c) => CATEGORY_LABEL[c].label).join(" e "));
    blocks.push(
      [
        `${icons} *${labels}* · ${minutes(route.durationSeconds)} · ${reais(route.fareCents)}`,
        toRides(route.segments).map(describeRide).join(" → "),
        ...reasons.map((r) => `• ${r}`),
      ].join("\n"),
    );
  }
  const closures = response.avoidedClosures;
  if (closures.length > 0) {
    const reasons = [...new Set(closures.map((c) => c.reasons[0]).filter(Boolean))].slice(0, 3);
    blocks.push(
      [`🚧 Desviei de ${plural(closures.length, "trecho bloqueado", "trechos bloqueados")}:`, ...reasons.map((r) => `• ${r}`)].join(
        "\n",
      ),
    );
  }
  if (response.sources.signals === "stub") {
    blocks.push("⚠️ Simulado: bloqueios e riscos desta demonstração são dados de exemplo.");
  }
  blocks.push(`🗺️ Ver no mapa: ${mapLink(appUrl, request)}`);
  blocks.push(OPT_IN_HINT);
  return blocks.join("\n\n");
}

const OPT_IN_HINT = "🔔 Alertas de interdição? Mande *avisar* (ou *parar* para sair).";

const NEED_ORIGIN_TIP = "📍 Dica: no WhatsApp, toque no clipe → Localização para mandar onde você está.";
const NOT_FOUND_TIP = "Exemplo: *de Copacabana para o Maracanã*.";

/** Converte a resposta do chat (mesmo contrato da web) em texto de WhatsApp. */
export function formatChatReply(response: ChatResponse, appUrl: string): string {
  switch (response.status) {
    case "routes":
      return response.request && response.routes.length > 0
        ? routesMessage({ ...response, request: response.request }, appUrl)
        : response.message;
    case "need_origin":
      return `${response.message}\n\n${NEED_ORIGIN_TIP}`;
    case "not_found":
      return `${response.message}\n\n${NOT_FOUND_TIP}`;
    case "need_destination":
    case "arrivals":
    case "unavailable":
    case "saved_routine":
      return response.message;
  }
}

export const MEDIA_NOT_SUPPORTED =
  "Por enquanto eu entendo texto, áudio e localização 📍. Escreva ou mande um áudio, por exemplo: *de Copacabana para o Maracanã*.";

export const AUDIO_FAILED =
  "Não consegui entender seu áudio agora. Pode escrever de onde você sai e para onde vai? Exemplo: *de Copacabana para o Maracanã*.";

export function formatAudioReply(transcript: string, reply: string): string {
  const clean = transcript.replace(/\s+/g, " ").trim();
  return `🎙️ Entendi: "${clean}"\n_Áudio transcrito por serviço externo._\n\n${reply}`;
}

export const AGENT_FAILED = "Desculpa, tive um problema para montar sua rota agora. Tenta de novo em instantes 🙏";

export const OPT_IN_CONFIRMED =
  "🔔 Pronto! Você vai receber os alertas de mobilidade do koé (interdições e problemas nas linhas aprovados pela Prefeitura). Para sair, mande *parar* quando quiser.";

export const OPT_OUT_CONFIRMED =
  "🔕 Pronto, você não vai mais receber alertas de mobilidade do koé. Para voltar a receber, mande *avisar* quando quiser.";

export const SUBSCRIPTION_FAILED = "Desculpa, não consegui atualizar seus alertas agora. Tenta de novo em instantes 🙏";

export type ProactiveAlert = { title: string; message: string };

export function formatProactiveAlert(alert: ProactiveAlert, appUrl: string): string {
  return [
    "🚨 *Alerta de mobilidade — Prefeitura do Rio*",
    `*${alert.title.trim()}*`,
    alert.message.trim(),
    `As rotas já levam este alerta em conta. Peça uma rota aqui ou veja o mapa: ${appUrl}`,
  ].join("\n\n");
}
