"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatResponse, LatLng, RankedRoute } from "@/domain/types";
import { KoeLogo } from "./logo";
import { RouteDetail } from "./route-detail";
import { SimulatedNote } from "./simulated-note";
import { CATEGORY_LABEL, fare, lineColor, lineLabel, minutes, placeName, rideLegs, walkSeconds } from "./format";

type Gps = { state: "off" } | { state: "asking" } | { state: "on"; location: LatLng } | { state: "denied" };

type Turn = { from: "user" | "koe"; text: string };

const SUGGESTIONS = ["Quero ir pra Lapa saindo de Botafogo", "Do Maracanã até Copacabana", "Da Central pro Santos Dumont"];

function userId(): string {
  const key = "koe-user-id";
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
}

async function ask(text: string, location: LatLng | undefined): Promise<ChatResponse | string> {
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channel: "web", userId: userId(), text, location }),
    });
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : null;
      return msg ?? "Não consegui responder agora. Tente de novo em instantes.";
    }
    return data as ChatResponse;
  } catch {
    return "Sem conexão com o Koé. Confira a internet e tente de novo.";
  }
}

export function KoeApp() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [gps, setGps] = useState<Gps>({ state: "off" });
  const [turns, setTurns] = useState<Turn[]>([]);
  const [answer, setAnswer] = useState<ChatResponse | null>(null);
  const [open, setOpen] = useState<RankedRoute | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, answer]);

  function askGps(then?: (loc: LatLng) => void) {
    if (!("geolocation" in navigator)) {
      setGps({ state: "denied" });
      return;
    }
    setGps({ state: "asking" });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const location = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setGps({ state: "on", location });
        then?.(location);
      },
      () => setGps({ state: "denied" }),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  }

  async function send(message: string, location = gps.state === "on" ? gps.location : undefined) {
    const clean = message.trim();
    if (!clean || busy) return;
    setBusy(true);
    setText("");
    setTurns((t) => [...t, { from: "user", text: clean }]);
    const res = await ask(clean, location);
    setBusy(false);
    if (typeof res === "string") {
      setTurns((t) => [...t, { from: "koe", text: res }]);
      return;
    }
    setTurns((t) => [...t, { from: "koe", text: res.message }]);
    setAnswer(res);
  }

  if (open && answer) {
    return <RouteDetail route={open} answer={answer} onBack={() => setOpen(null)} />;
  }

  const routes = answer?.status === "routes" ? uniqueRoutes(answer.routes) : [];
  const simulated = answer?.sources.signals === "stub";
  const needOrigin = answer?.status === "need_origin" && turns.at(-1)?.from === "koe";

  return (
    <div className="koe-screen">
      <header className="koe-header">
        <div className="koe-header-row">
          <KoeLogo height={34} />
          <button type="button" className="koe-gps" onClick={() => askGps()} aria-live="polite">
            <span className={`koe-dot ${gps.state === "on" ? "on" : ""}`} aria-hidden="true" />
            {gps.state === "on" ? "Usando sua localização" : gps.state === "asking" ? "Localizando…" : gps.state === "denied" ? "Sem localização" : "Usar minha localização"}
          </button>
        </div>
        <form
          className="koe-search"
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          <label htmlFor="koe-q" className="koe-sr">
            Para onde você vai?
          </label>
          <input
            id="koe-q"
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Para onde você vai?"
            maxLength={500}
            autoComplete="off"
            enterKeyHint="send"
          />
          <button type="submit" disabled={!text.trim() || busy} aria-label="Buscar rota" className="koe-send">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </form>
      </header>

      <main className="koe-main">
        {turns.length === 0 && (
          <section className="koe-empty">
            <h1>Para onde você vai hoje?</h1>
            <p>Escreva do seu jeito, com origem e destino. O Koé procura ônibus, metrô e VLT e desvia de interdições.</p>
            <div className="koe-chips">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="koe-chip" onClick={() => void send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </section>
        )}

        {turns.length > 0 && (
          <ol className="koe-turns" aria-label="Conversa">
            {turns.map((t, i) => (
              <li key={i} className={`koe-bubble ${t.from}`}>
                {t.text}
              </li>
            ))}
            {busy && (
              <li className="koe-bubble koe thinking" aria-label="Procurando rotas">
                <span />
                <span />
                <span />
              </li>
            )}
          </ol>
        )}

        {needOrigin && gps.state !== "on" && (
          <button type="button" className="koe-cta" onClick={() => askGps((loc) => void send("Saio daqui, da minha localização", loc))}>
            Sair da minha localização
          </button>
        )}

        {routes.length > 0 && answer?.request && (
          <section className="koe-results" aria-label="Rotas encontradas">
            <div className="koe-fromto">
              <span className="koe-chip static">De: {placeName(answer.request.origin.name, "Você")}</span>
              <span className="koe-chip static">Para: {placeName(answer.request.destination.name, "Destino")}</span>
            </div>
            {simulated && <SimulatedNote />}
            {answer.avoidedClosures.length > 0 && (
              <p className="koe-alert">
                <span className="koe-dot bad" aria-hidden="true" />
                {answer.avoidedClosures.length === 1 ? "1 interdição no caminho." : `${answer.avoidedClosures.length} interdições no caminho.`} As rotas já desviam.
              </p>
            )}
            <ul className="koe-cards">
              {routes.map(({ route, categories }) => (
                <li key={route.id}>
                  <button type="button" className="koe-card" onClick={() => setOpen(route)}>
                    <span className="koe-card-kicker">{categories.map((c) => CATEGORY_LABEL[c]).join(" · ")}</span>
                    <span className="koe-card-main">
                      <strong>{minutes(route.durationSeconds)}</strong>
                      <span className="koe-fare">{fare(route.fareCents)}</span>
                    </span>
                    <span className="koe-legs">
                      {rideLegs(route.segments).map((l) => {
                        const c = lineColor(l.first);
                        return (
                          <span key={l.key} className="koe-badge" style={{ background: c.bg, color: c.ink }}>
                            {lineLabel(l.first)}
                          </span>
                        );
                      })}
                      <span className="koe-walk">{minutes(walkSeconds(route.segments))} a pé</span>
                    </span>
                    {route.reasons[0] && <span className="koe-reason">{route.reasons[0]}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {answer?.status === "routes" && routes.length === 0 && <p className="koe-note">Não achei caminho de transporte público para esse trajeto agora.</p>}
        <div ref={endRef} />
      </main>
    </div>
  );
}

/** A mesma rota pode vencer duas categorias: junta numa entrada só. */
function uniqueRoutes(routes: readonly RankedRoute[]) {
  const byId = new Map<string, { route: RankedRoute; categories: RankedRoute["category"][] }>();
  for (const r of routes) {
    const hit = byId.get(r.id);
    if (hit) hit.categories.push(r.category);
    else byId.set(r.id, { route: r, categories: [r.category] });
  }
  return [...byId.values()];
}
