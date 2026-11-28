import type { AgentSource, ChatRequest, ChatResponse, ChatStatus, Place, RouteRequest } from "@/domain/types";
import { planRoutesDetailed, type RoutingResult } from "@/lib/routing";
import { AgentChain, type ChainLink } from "./agent/chain";
import { extractByRules } from "./agent/demo";
import { answerArrivalQuestion, parseArrivalQuestion } from "./arrivals";
import { getDefaultGeocoder, type PlaceGeocoder } from "./geocode";
import { isInRio, lookupPlace } from "./places";
import { toPlainText, type Draft, type PlaceMention } from "./schema";
import type { ChatStore } from "./store";

export type ChatDeps = {
  store: ChatStore;
  links: readonly ChainLink[];
  planRoutes?: (request: RouteRequest) => Promise<RoutingResult>;
  geocodePlace?: PlaceGeocoder;
  now?: () => Date;
  log?: (line: string) => void;
  /** Origem dos sinais para respostas sem rota; nas com rota vale a do roteamento. */
  signalSource?: "stub" | "remote";
};

/** Agora no fuso do Rio (UTC-3, sem horário de verão desde 2019). */
function rioNow(now: Date): string {
  return new Date(now.getTime() - 3 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "-03:00");
}

type Resolved = { place: Place; viaGeocode?: boolean } | { missing: string };

/**
 * Dicionário local primeiro (0 ms); depois geocoding restrito ao Rio; por fim a
 * coordenada sugerida pelo modelo, se cair dentro do município.
 */
async function resolve(mention: PlaceMention, geocodePlace: PlaceGeocoder, log: (line: string) => void): Promise<Resolved> {
  const known = lookupPlace(mention.name);
  if (known) return { place: known };
  try {
    const geocoded = await geocodePlace(mention.name);
    if (geocoded && isInRio(geocoded.location)) return { place: geocoded, viaGeocode: true };
  } catch (error) {
    log(`geocoding falhou (${error instanceof Error ? error.name : "erro"})`);
  }
  if (mention.lat !== null && mention.lng !== null) {
    const location = { lat: mention.lat, lng: mention.lng };
    if (isInRio(location)) return { place: { name: mention.name, location } };
  }
  return { missing: mention.name };
}


/**
 * Uma mensagem do passageiro, de qualquer canal. Nunca rejeita: falha do Redis
 * vira conversa sem memória e falha do roteamento vira `unavailable`.
 */
export async function handleChatMessage(input: ChatRequest, deps: ChatDeps): Promise<ChatResponse> {
  const {
    store,
    links,
    planRoutes = (r) => planRoutesDetailed(r),
    geocodePlace = getDefaultGeocoder(),
    now = () => new Date(),
    log = () => {},
  } = deps;
  const reply = (status: ChatStatus, message: string, agent: AgentSource, extra: Partial<ChatResponse> = {}): ChatResponse => ({
    status,
    message: toPlainText(message),
    routes: [],
    avoidedClosures: [],
    sources: { agent, signals: deps.signalSource ?? "stub" },
    ...extra,
  });
  const key = `${input.channel}:${input.userId}`;

  // "Quando chega o 006 no ponto X?": previsão do modelo de chegada, sem passar pelo agente.
  // Pedido com origem e destino ("quando chego no Centro saindo de Copacabana?") é viagem: vai pro roteamento.
  // Com número de linha ("quanto falta pro 249 na Paulo de Medeiros?") é previsão, mesmo que as regras leiam um "de X".
  const trip = extractByRules({ text: input.text });
  const parsedArrival = parseArrivalQuestion(input.text);
  const arrivalQuestion = trip.origin && trip.destination && !parsedArrival?.line ? null : parsedArrival;
  if (arrivalQuestion) {
    const here = input.location && isInRio(input.location) ? input.location : undefined;
    let answer = answerArrivalQuestion(arrivalQuestion, { location: here });
    if (!answer.found && arrivalQuestion.stop) {
      const resolved = await resolve({ name: arrivalQuestion.stop, lat: null, lng: null }, geocodePlace, log);
      if ("place" in resolved) {
        answer = answerArrivalQuestion(arrivalQuestion, {
          location: resolved.place.location,
          placeName: resolved.place.name ?? arrivalQuestion.stop,
        });
      }
    }
    return reply("arrivals", answer.message, "demo");
  }

  const draft: Draft = (await store.getDraft(key)) ?? {};
  const chain = new AgentChain(links, log);

  const extracted = await chain.run("extract", (p, signal) => p.extract({ text: input.text, awaiting: draft.awaiting }, signal));
  let agent = extracted.source;
  const { origin, destination, preferences } = extracted.value;

  const next: Draft = { origin: draft.origin, destination: draft.destination, preferences: draft.preferences };
  if (preferences.length) next.preferences = preferences;
  const missingNames: string[] = [];
  let usedGeocode = false;
  for (const [slot, mention] of [
    ["origin", origin],
    ["destination", destination],
  ] as const) {
    if (!mention) continue;
    const resolved = await resolve(mention, geocodePlace, log);
    if ("place" in resolved) {
      next[slot] = resolved.place;
      if (resolved.viaGeocode) usedGeocode = true;
    } else missingNames.push(resolved.missing);
  }

  if (missingNames.length) {
    next.awaiting = !next.destination ? "destination" : !next.origin ? "origin" : undefined;
    await store.setDraft(key, next);
    return reply(
      "not_found",
      `Não encontrei "${missingNames.join('" nem "')}" no Rio. Pode dizer um bairro, estação ou ponto próximo?`,
      agent,
    );
  }

  if (!next.origin && input.location && isInRio(input.location)) {
    next.origin = { name: "Sua localização", location: input.location };
  }

  const credit = usedGeocode ? "\nLocalização: OpenStreetMap." : "";

  if (!next.destination) {
    next.awaiting = "destination";
    await store.setDraft(key, next);
    const prefix = next.origin ? `Saindo de ${next.origin.name}. ` : "";
    return reply("need_destination", `${prefix}Para onde você quer ir?${credit}`, agent);
  }
  if (!next.origin) {
    next.awaiting = "origin";
    await store.setDraft(key, next);
    return reply(
      "need_origin",
      `Indo para ${next.destination.name}. De onde você sai? Pode mandar um bairro, uma estação ou compartilhar sua localização.${credit}`,
      agent,
    );
  }

  const request: RouteRequest = {
    origin: next.origin,
    destination: next.destination,
    departAt: rioNow(now()),
    ...(next.preferences?.length ? { preferences: next.preferences } : {}),
  };
  let result: RoutingResult;
  try {
    result = await planRoutes(request);
  } catch (error) {
    log(`roteamento falhou (${error instanceof Error ? error.name : "erro"})`);
    return reply("unavailable", "Não consegui calcular rotas agora. Tente de novo em instantes.", agent, { request });
  }

  const explained = await chain.run("explain", (p, signal) =>
    p.explain(
      {
        request: { ...request, origin: next.origin!, destination: next.destination! },
        routes: result.routes,
        avoidedClosures: result.avoidedClosures,
        signalSource: result.signalSource,
      },
      signal,
    ),
  );
  agent = explained.source;
  await store.setDraft(key, undefined);

  // Sempre diz o que entendeu, para o passageiro corrigir um lugar errado.
  const understood = `De ${next.origin.name ?? "origem"} para ${next.destination.name ?? "destino"}.`;
  return reply("routes", `${understood}\n${explained.value}${credit}`, agent, {
    request,
    routes: result.routes,
    avoidedClosures: result.avoidedClosures.map((c) => ({ segmentId: c.segmentId, location: c.location, reasons: c.reasons })),
    sources: { agent, signals: result.signalSource },
  });
}
