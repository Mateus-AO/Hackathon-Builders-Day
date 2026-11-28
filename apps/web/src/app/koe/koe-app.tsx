"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { RankedRoute } from "@/domain/types";
import { Ajustes, DEFAULT_SETTINGS, type Settings } from "./ajustes";
import { Bairros } from "./bairros";
import { Busca } from "./busca";
import { EXAMPLE_TRIPS, type SavedTrip } from "./examples";
import { lineLabel, placeName, rideLegs } from "./format";
import { Inicio } from "./inicio";
import { MinhasRotas } from "./minhas-rotas";
import { Riscos } from "./riscos";
import { RouteDetail } from "./route-detail";
import { parseRouteLink } from "./route-link";
import { BottomNav, type Tab } from "./ui";
import { useChat } from "./use-chat";
import { Viagem } from "./viagem";

type Overlay = { kind: "busca" } | { kind: "rota"; route: RankedRoute } | { kind: "viagem"; route: RankedRoute } | { kind: "bairros" } | null;

function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) setValue(JSON.parse(raw) as T);
    } catch {
      /* valor salvo corrompido: segue com o padrão */
    }
  }, [key]);
  return [
    value,
    (v: T) => {
      setValue(v);
      localStorage.setItem(key, JSON.stringify(v));
    },
  ];
}

export function KoeApp() {
  const chat = useChat();
  const [tab, setTab] = useState<Tab>("inicio");
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [trips, setTrips] = useStored<SavedTrip[]>("koe-trips", EXAMPLE_TRIPS);
  const [settings, setSettings] = useStored<Settings>("koe-settings", DEFAULT_SETTINGS);
  const [bairros, setBairros] = useStored<string[]>("koe-bairros", ["Botafogo", "Centro", "Tijuca"]);
  const [fresh, setFresh] = useState("");

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab, overlay?.kind]);
  useEffect(() => {
    document.documentElement.dataset.theme = settings.on.dark ? "dark" : "light";
  }, [settings.on.dark]);

  const { loadByCoords } = chat;
  useEffect(() => {
    const deep = parseRouteLink(window.location.search);
    if (!deep) return;
    setOverlay({ kind: "busca" });
    void loadByCoords(deep.origin, deep.destination);
  }, [loadByCoords]);

  function openTrip(trip: SavedTrip, alternative: boolean) {
    chat.reset();
    setOverlay({ kind: "busca" });
    void chat.send(alternative ? `${trip.query}, evitando a Praça da Bandeira` : trip.query);
  }

  function saveRoute(route: RankedRoute) {
    const req = chat.answer?.request;
    const from = placeName(req?.origin.name, "Você");
    const to = placeName(req?.destination.name, "Destino");
    const id = `r${Date.now()}`;
    setTrips([
      ...trips,
      { id, kind: "other", name: `Ir para ${to}`, path: `${from} → ${to}`, query: `De ${from} para ${to}`, codes: rideLegs(route.segments).map((l) => lineLabel(l.first)), when: "Salva agora", typical: `até ${to}` },
    ]);
    setFresh(id);
  }

  let screen: ReactNode;
  let showNav = true;

  if (overlay?.kind === "busca") {
    showNav = false;
    screen = <Busca chat={chat} onBack={() => setOverlay(null)} onOpen={(route) => setOverlay({ kind: "rota", route })} />;
  } else if (overlay?.kind === "rota" && chat.answer) {
    showNav = false;
    const req = chat.answer.request;
    const path = `${placeName(req?.origin.name, "Você")} → ${placeName(req?.destination.name, "Destino")}`;
    screen = (
      <RouteDetail
        route={overlay.route}
        answer={chat.answer}
        onBack={() => setOverlay({ kind: "busca" })}
        onStart={() => setOverlay({ kind: "viagem", route: overlay.route })}
        onSave={() => saveRoute(overlay.route)}
        saved={trips.some((t) => t.path === path)}
      />
    );
  } else if (overlay?.kind === "viagem") {
    showNav = false;
    screen = (
      <Viagem
        route={overlay.route}
        origin={chat.answer?.request?.origin.name}
        destination={chat.answer?.request?.destination.name}
        onExit={() => setOverlay({ kind: "rota", route: overlay.route })}
        onDone={() => {
          setOverlay(null);
          setTab("inicio");
        }}
      />
    );
  } else if (overlay?.kind === "bairros") {
    showNav = false;
    screen = <Bairros selected={bairros} onChange={setBairros} onBack={() => setOverlay(null)} />;
  } else if (tab === "inicio") {
    screen = (
      <Inicio
        trips={trips}
        gps={chat.gps}
        onSearch={() => setOverlay({ kind: "busca" })}
        onOpenTrip={openTrip}
        onEditTrips={() => setTab("rotas")}
        onGps={() => chat.askGps()}
      />
    );
  } else if (tab === "rotas") {
    screen = <MinhasRotas trips={trips} onChange={setTrips} onOpen={openTrip} fresh={fresh} />;
  } else if (tab === "riscos") {
    screen = <Riscos />;
  } else {
    screen = <Ajustes settings={settings} onChange={setSettings} bairros={bairros} onBairros={() => setOverlay({ kind: "bairros" })} />;
  }

  return (
    <div className={`koe-screen ${settings.on.bigText ? "big" : ""} ${showNav ? "" : "no-nav"} view-${overlay?.kind ?? tab}`}>
      {screen}
      {(
        <BottomNav
          hiddenOnPhone={!showNav}
          tab={tab}
          onTab={(t) => {
            setOverlay(null);
            setTab(t);
          }}
        />
      )}
    </div>
  );
}
