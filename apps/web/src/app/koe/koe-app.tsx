"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { DEFAULT_SETTINGS, withDefaults, type Settings } from "./settings";
import { EXAMPLE_TRIPS, type SavedTrip } from "./examples";
import { BottomNav, type Tab } from "./ui";
import { useChat, type Chat } from "./use-chat";

function tabOf(pathname: string): Tab | null {
  if (pathname === "/") return "inicio";
  if (pathname.startsWith("/minhas-rotas")) return "rotas";
  if (pathname.startsWith("/riscos")) return "riscos";
  if (pathname === "/ajustes") return "ajustes";
  return null;
}

/** Link de busca compartilhável: `/rotas?q=...`. */
export function searchHref(query: string) {
  return `/rotas?${new URLSearchParams({ q: query })}`;
}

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

type Koe = {
  chat: Chat;
  /** Última busca enviada a partir da URL: evita reenviar a mesma ao voltar para ela. */
  sentQuery: RefObject<string | null>;
  trips: SavedTrip[];
  setTrips: (t: SavedTrip[]) => void;
  settings: Settings;
  setSettings: (s: Settings) => void;
  bairros: string[];
  setBairros: (b: string[]) => void;
  fresh: string;
  setFresh: (id: string) => void;
};

const KoeContext = createContext<Koe | null>(null);

export function useKoe(): Koe {
  const koe = useContext(KoeContext);
  if (!koe) throw new Error("useKoe fora do KoeShell");
  return koe;
}

/** Estado do app que sobrevive à navegação entre páginas, mais a moldura (tema, menu). */
export function KoeShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const chat = useChat();
  const sentQuery = useRef<string | null>(null);
  const [trips, setTrips] = useStored<SavedTrip[]>("koe-trips", EXAMPLE_TRIPS);
  const [stored, setSettings] = useStored<Settings>("koe-settings", DEFAULT_SETTINGS);
  const settings = withDefaults(stored);
  const [bairros, setBairros] = useStored<string[]>("koe-bairros", ["Botafogo", "Centro", "Tijuca"]);
  const [fresh, setFresh] = useState("");

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = settings.theme === "claro" ? "light" : "dark";
    root.dataset.tone = settings.theme === "escuro" ? "black" : "blue";
  }, [settings.theme]);

  const tab = tabOf(pathname);
  const showNav = tab !== null;

  return (
    <KoeContext.Provider value={{ chat, sentQuery, trips, setTrips, settings, setSettings, bairros, setBairros, fresh, setFresh }}>
      <div className={`koe-screen ${settings.on.bigText ? "big" : ""} ${showNav ? "" : "no-nav"}`}>
        {children}
        <BottomNav hiddenOnPhone={!showNav} tab={tab} />
      </div>
    </KoeContext.Provider>
  );
}

/** Classe `view-*` que o CSS usa para o layout de cada tela, e volta ao topo quando a tela muda. */
export function View({ name, children }: { name: string; children: ReactNode }) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [name]);
  return (
    <div className={`view-${name}`} style={{ display: "contents" }}>
      {children}
    </div>
  );
}
