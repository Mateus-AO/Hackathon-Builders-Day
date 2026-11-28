import type { ChoiceKey, RouteChoice } from "./choices";
import type { ChatResponse, LatLng, RankCategory, RankedRoute, RouteRequest, RouteSegment } from "@/domain/types";
import { shortRoutePath } from "@/lib/short-link";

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

function describeRide(ride: Ride, isLast: boolean): string {
  if (ride.mode === "walk") {
    const to = isLast ? "o destino" : stationName(ride.to);
    return `${MODE_ICON.walk} Caminhe ${minutes(ride.durationSeconds)}${to ? ` até ${to}` : ""}`;
  }
  const line = ride.mode === "bus" ? `Ônibus ${ride.line}` : ride.line;
  return `${MODE_ICON[ride.mode]} *${line}*: ${stationName(ride.from)} → ${stationName(ride.to)}`;
}

type RouteGroup = { route: RankedRoute; categories: RankCategory[]; reasons: string[] };

/** Uma rota que ganha várias categorias aparece uma vez só, com as categorias juntas. */
function groupById(routes: readonly RankedRoute[]): RouteGroup[] {
  const groups = new Map<string, RouteGroup>();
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

/**
 * Melhor no geral: a rota que ganha mais categorias; no empate, a de menor tempo e tarifa
 * somados em proporção ao pior valor de cada um.
 */
function bestOverall(groups: readonly RouteGroup[]): RouteGroup {
  const maxTime = Math.max(...groups.map((g) => g.route.durationSeconds), 1);
  const maxFare = Math.max(...groups.map((g) => g.route.fareCents), 1);
  const cost = (g: RouteGroup) => g.route.durationSeconds / maxTime + g.route.fareCents / maxFare;
  return [...groups].sort((a, b) => b.categories.length - a.categories.length || cost(a) - cost(b))[0]!;
}

const coord = (p: LatLng) => `${p.lat},${p.lng}`;

/** Link para o mapa interativo do app web com a mesma busca: o curto (`/r/...`) quando cabe. */
export function mapLink(appUrl: string, request: RouteRequest): string {
  const short = shortRoutePath(request);
  if (short) return `${appUrl}${short}`;
  const params = new URLSearchParams({ from: coord(request.origin.location), to: coord(request.destination.location) });
  if (request.origin.name) params.set("fromName", request.origin.name);
  if (request.destination.name) params.set("toName", request.destination.name);
  return `${appUrl}/?${params.toString().replace(/%2C/g, ",")}`;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

type RoutesResponse = ChatResponse & { request: RouteRequest };

const CHOICE_LABEL: Record<ChoiceKey, { icon: string; label: string }> = {
  ...CATEGORY_LABEL,
  overall: { icon: "⭐", label: "melhor no geral" },
};

const NUMBER_ICON = ["1️⃣", "2️⃣", "3️⃣", "4️⃣"];

function trip(request: RouteRequest): string {
  return `${request.origin.name ?? "Sua origem"} → ${request.destination.name ?? "seu destino"}`;
}

function answerHint(count: number): string {
  const numbers = Array.from({ length: count }, (_, i) => String(i + 1));
  return `${numbers.slice(0, -1).join(", ")} ou ${numbers.at(-1)}`;
}

/** Uma rota só, em blocos curtos: resumo, passo a passo, por quê, avisos e mapa. */
function routeDetail(
  response: RoutesResponse,
  key: ChoiceKey,
  group: RouteGroup,
  appUrl: string,
  choiceCount: number,
): string {
  const { route } = group;
  const { icon, label } = CHOICE_LABEL[key];
  const rides = toRides(route.segments);
  const wins =
    key === "overall" ? group.categories.map((c) => CATEGORY_LABEL[c].label) : group.categories.filter((c) => c !== key).map((c) => CATEGORY_LABEL[c].label);
  const blocks = [
    [
      `${icon} *${capitalize(label)}* · ${trip(response.request)}`,
      `⏱️ ${minutes(route.durationSeconds)}   💵 ${reais(route.fareCents)}`,
      ...(wins.length > 0 ? [`_Também é a ${wins.join(" e ")}._`] : []),
    ].join("\n"),
    ["*Passo a passo*", ...rides.map((ride, i) => `${i + 1}. ${describeRide(ride, i === rides.length - 1)}`)].join("\n"),
  ];
  const reasons = group.reasons.slice(0, 2);
  if (reasons.length > 0) blocks.push(["*Por que esta rota*", ...reasons.map((r) => `• ${r}`)].join("\n"));

  const notices: string[] = [];
  const closures = response.avoidedClosures;
  if (closures.length > 0) {
    const reason = closures.map((c) => c.reasons[0]).find(Boolean);
    notices.push(`🚧 Desviei de ${plural(closures.length, "trecho bloqueado", "trechos bloqueados")}${reason ? ` (${reason})` : ""}.`);
  }
  if (response.sources.signals === "stub") notices.push("⚠️ Simulado: bloqueios e riscos são dados de exemplo.");
  if (notices.length > 0) blocks.push(notices.join("\n"));

  const footer = [`🗺️ Mapa: ${mapLink(appUrl, response.request)}`];
  if (choiceCount > 1) footer.push(`↩️ Ver outra opção: responda ${answerHint(choiceCount)}.`);
  footer.push(OPT_IN_HINT);
  blocks.push(footer.join("\n"));
  return blocks.join("\n\n");
}

/** As opções na ordem da pergunta: rápida, barata, segura (as que existem) e melhor no geral. */
function buildChoices(response: RoutesResponse): { key: ChoiceKey; group: RouteGroup }[] {
  const groups = groupById(response.routes);
  const options: { key: ChoiceKey; group: RouteGroup }[] = [];
  for (const category of ["fastest", "cheapest", "safest"] as const) {
    const group = groups.find((g) => g.categories.includes(category));
    if (group) options.push({ key: category, group });
  }
  if (groups.length > 1) options.push({ key: "overall", group: bestOverall(groups) });
  return options;
}

function choiceQuestion(response: RoutesResponse, options: { key: ChoiceKey; group: RouteGroup }[]): string {
  const lines = options.map(({ key, group }, i) => {
    const { icon, label } = CHOICE_LABEL[key];
    const summary = key === "overall" ? "" : ` · ${minutes(group.route.durationSeconds)} · ${reais(group.route.fareCents)}`;
    return `${NUMBER_ICON[i]} ${icon} ${capitalize(label)}${summary}`;
  });
  return [
    `🚦 *${trip(response.request)}*\nQue tipo de rota você prefere?`,
    lines.join("\n"),
    `Responda ${answerHint(options.length)}.`,
  ].join("\n\n");
}

/**
 * Rotas no WhatsApp em duas etapas: primeiro pergunta o tipo de rota e guarda cada opção já
 * formatada; a resposta ("2", "barata") manda só a rota escolhida. Se o passageiro já disse o que
 * prefere, ou se uma rota só ganha tudo, manda a rota direto.
 */
export function formatRoutesReply(response: RoutesResponse, appUrl: string): { text: string; choices: RouteChoice[] } {
  const options = buildChoices(response);
  const choices = options.map(({ key, group }) => ({
    key,
    message: routeDetail(response, key, group, appUrl, options.length),
  }));
  const preferred = response.request.preferences?.[0];
  const direct = options.length === 1 ? choices[0] : choices.find((c) => c.key === preferred);
  return { text: direct ? direct.message : choiceQuestion(response, options), choices };
}

const OPT_IN_HINT = "🔔 Alertas de interdição: mande *avisar*.";

const NEED_ORIGIN_TIP = "📍 Dica: no WhatsApp, toque no clipe → Localização para mandar onde você está.";
const NOT_FOUND_TIP = "Exemplo: *de Copacabana para o Maracanã*.";

/** Converte a resposta do chat (mesmo contrato da web) em texto de WhatsApp. */
export function formatChatReply(response: ChatResponse, appUrl: string): string {
  switch (response.status) {
    case "routes":
      return response.request && response.routes.length > 0
        ? formatRoutesReply({ ...response, request: response.request }, appUrl).text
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
