"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";
import type { ChatStatus, RankedRoute } from "@/domain/types";
import { Ajustes } from "./ajustes";
import { Bairros } from "./bairros";
import { Busca } from "./busca";
import type { SavedTrip } from "./examples";
import { lineLabel, placeName, rideLegs } from "./format";
import { Inicio } from "./inicio";
import { searchHref, useKoe, View } from "./koe-app";
import { MinhasRotas } from "./minhas-rotas";
import { Riscos } from "./riscos";
import { RouteDetail } from "./route-detail";
import { parseRouteLink } from "./route-link";
import { coordsParamsFromRequest, searchFromParams } from "./search-query";
import { Viagem } from "./viagem";

function tripHref(trip: SavedTrip, alternative: boolean) {
  return searchHref(alternative ? `${trip.query}, evitando a Praça da Bandeira` : trip.query);
}

function isFollowUpStatus(status: ChatStatus | undefined): boolean {
  return status === "need_origin" || status === "need_destination" || status === "not_found";
}

/** Isola `useSearchParams` em um boundary mínimo para não abortar o SSR de `<Inicio />`. */
function WhatsAppLinkRedirect() {
  const router = useRouter();
  const params = useSearchParams();
  const deepLink = parseRouteLink(new URLSearchParams(params.toString())) !== null;
  useEffect(() => {
    if (deepLink) router.replace(`/rotas?${params.toString()}`);
  }, [deepLink, params, router]);
  return null;
}

export function InicioPage() {
  const router = useRouter();
  const { chat, trips } = useKoe();
  return (
    <View name="inicio">
      <Suspense>
        <WhatsAppLinkRedirect />
      </Suspense>
      <Inicio
        trips={trips}
        gps={chat.gps}
        onSearch={() => router.push("/rotas")}
        onOpenTrip={(t, alternative) => router.push(tripHref(t, alternative))}
        onEditTrips={() => router.push("/minhas-rotas")}
        onGps={() => chat.askGps()}
      />
    </View>
  );
}

/**
 * `/rotas?from=&to=` (nomes ou `<lat>,<lng>`) ou `?q=` abre a busca e já pesquisa. `rota=<id>` abre o detalhe e
 * `viagem=1` a viagem, então voltar/avançar do navegador e links compartilhados funcionam.
 */
export function RotasPage() {
  const params = useSearchParams();
  const router = useRouter();
  const { chat, sentQuery, trips, setTrips, setFresh } = useKoe();
  const { answer, reset, send, loadByCoords } = chat;
  const search = searchFromParams(params);
  const rotaId = params.get("rota");
  const viagem = params.get("viagem") === "1";
  const pendingFollowUp = useRef(false);

  const key = search?.key;
  useEffect(() => {
    if (!search || search.key === sentQuery.current) return;
    pendingFollowUp.current = false;
    sentQuery.current = search.key;
    reset();
    void (search.kind === "coords" ? loadByCoords(search.origin, search.destination) : send(search.text));
    // `search` é derivado da URL a cada render; `key` diz quando ele mudou de fato.
  }, [key, reset, send, loadByCoords, sentQuery]);

  useEffect(() => {
    if (isFollowUpStatus(answer?.status)) {
      pendingFollowUp.current = true;
      return;
    }
    if (answer?.status !== "routes" || !answer.request || !pendingFollowUp.current) return;
    pendingFollowUp.current = false;
    const next = coordsParamsFromRequest(answer.request);
    if (rotaId) next.set("rota", rotaId);
    if (viagem) next.set("viagem", "1");
    const nextSearch = searchFromParams(next);
    if (nextSearch) sentQuery.current = nextSearch.key;
    router.replace(`/rotas?${next.toString()}`);
  }, [answer, rotaId, viagem, router, sentQuery]);

  function href(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    const s = next.toString();
    return s ? `/rotas?${s}` : "/rotas";
  }

  function ask(text: string) {
    if (isFollowUpStatus(answer?.status)) {
      pendingFollowUp.current = true;
      void send(text);
      return;
    }
    pendingFollowUp.current = false;
    sentQuery.current = text;
    router.push(searchHref(text));
    void send(text);
  }

  function saveRoute(route: RankedRoute) {
    const req = answer?.request;
    const from = placeName(req?.origin.name, "Você");
    const to = placeName(req?.destination.name, "Destino");
    const id = `r${Date.now()}`;
    setTrips([
      ...trips,
      { id, kind: "other", name: `Ir para ${to}`, path: `${from} → ${to}`, query: `De ${from} para ${to}`, codes: rideLegs(route.segments).map((l) => lineLabel(l.first)), when: "Salva agora", typical: `até ${to}` },
    ]);
    setFresh(id);
  }

  const route = rotaId && answer?.status === "routes" ? answer.routes.find((r) => r.id === rotaId) : undefined;

  if (route && answer && viagem) {
    return (
      <View name="viagem">
        <Viagem
          route={route}
          origin={answer.request?.origin.name}
          destination={answer.request?.destination.name}
          onExit={() => router.push(href({ viagem: null }))}
          onDone={() => router.push("/")}
        />
      </View>
    );
  }

  if (route && answer) {
    const req = answer.request;
    const path = `${placeName(req?.origin.name, "Você")} → ${placeName(req?.destination.name, "Destino")}`;
    return (
      <View name="rota">
        <RouteDetail
          route={route}
          answer={answer}
          onBack={() => router.push(href({ rota: null, viagem: null }))}
          onStart={() => router.push(href({ viagem: "1" }))}
          onSave={() => saveRoute(route)}
          saved={trips.some((t) => t.path === path)}
        />
      </View>
    );
  }

  return (
    <View name="busca">
      <Busca chat={chat} onAsk={ask} onBack={() => router.push("/")} onOpen={(r) => router.push(href({ rota: r.id, viagem: null }))} />
    </View>
  );
}

export function MinhasRotasPage() {
  const router = useRouter();
  const { trips, setTrips, fresh } = useKoe();
  return (
    <View name="minhas-rotas">
      <MinhasRotas trips={trips} onChange={setTrips} onOpen={(t, alternative) => router.push(tripHref(t, alternative))} fresh={fresh} />
    </View>
  );
}

export function RiscosPage() {
  const { trips } = useKoe();
  return (
    <View name="riscos">
      <Riscos trips={trips} />
    </View>
  );
}

export function AjustesPage() {
  const router = useRouter();
  const { settings, setSettings, bairros } = useKoe();
  return (
    <View name="ajustes">
      <Ajustes settings={settings} onChange={setSettings} bairros={bairros} onBairros={() => router.push("/ajustes/bairros")} />
    </View>
  );
}

export function BairrosPage() {
  const router = useRouter();
  const { bairros, setBairros, settings } = useKoe();
  return (
    <View name="bairros">
      <Bairros selected={bairros} onChange={setBairros} nearby={settings.on.nearby} onBack={() => router.push("/ajustes")} />
    </View>
  );
}
