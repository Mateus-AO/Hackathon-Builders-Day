"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { RankedRoute } from "@/domain/types";
import { CATEGORY_LABEL, fare, lineColor, lineLabel, minutes, placeName, rideLegs, walkSeconds } from "./format";
import { dedupeClosures, RouteMap } from "./route-map";
import { ArrowRight, Back, Badge, Simulado } from "./ui";
import type { Chat } from "./use-chat";
import { stepLabel } from "./use-progress";

const SUGGESTIONS = ["Quero ir pra Lapa saindo de Botafogo", "Do Maracanã até Copacabana", "Da Central pro Santos Dumont"];

/** `onAsk` leva o pedido para a URL (`/rotas?q=`); o GPS de origem responde direto na conversa. */
export function Busca({ chat, onAsk, onBack, onOpen }: { chat: Chat; onAsk: (text: string) => void; onBack: () => void; onOpen: (route: RankedRoute) => void }) {
  const { busy, progress, gps, turns, answer, send, askGps } = chat;
  const [text, setText] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (turns.length === 0) inputRef.current?.focus();
  }, [turns.length]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, answer, busy]);
  useEffect(() => {
    setSelectedId(null);
  }, [answer]);

  const routes = useMemo(() => (answer?.status === "routes" ? uniqueRoutes(answer.routes) : []), [answer]);
  const allRoutes = useMemo(() => routes.map((r) => r.route), [routes]);
  const closuresCount = useMemo(() => dedupeClosures(answer?.avoidedClosures ?? []).length, [answer]);
  const activeRoute = routes.find((r) => r.route.id === selectedId)?.route ?? routes[0]?.route ?? null;
  const lastIsKoe = turns.at(-1)?.from === "koe";
  const needOrigin = answer?.status === "need_origin" && lastIsKoe && !busy;
  const gpsUsable = !(gps.state === "on" && !gps.inRio) && gps.state !== "denied";

  return (
    <>
      <header className="koe-header">
        <div className="koe-header-row start">
          <button type="button" className="koe-back" onClick={onBack} aria-label="Voltar ao início">
            <Back />
          </button>
          <span className="koe-header-title">Para onde você vai?</span>
        </div>
        <form
          className="koe-search"
          onSubmit={(e) => {
            e.preventDefault();
            const t = text.trim();
            if (!t) return;
            setText("");
            onAsk(t);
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
            placeholder="Ex.: quero ir pra Lapa"
            maxLength={500}
            autoComplete="off"
            enterKeyHint="send"
          />
          <button type="submit" disabled={!text.trim() || busy} aria-label="Buscar rota" className="koe-send">
            <ArrowRight />
          </button>
        </form>
      </header>

      <main className="koe-main">
        {turns.length === 0 && (
          <section className="koe-empty">
            <p>Escreva do seu jeito, com origem e destino. O koé procura ônibus, metrô e VLT e desvia de interdições.</p>
            <div className="koe-chips">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="koe-chip" onClick={() => onAsk(s)}>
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
              <li className="koe-bubble koe koe-loading" role="status">
                <span className="koe-loading-label">{stepLabel(progress.pct)}…</span>
                <span className="koe-loading-track" aria-hidden>
                  <span style={{ width: `${progress.pct}%`, transitionDuration: `${progress.ms}ms` }} />
                </span>
              </li>
            )}
          </ol>
        )}

        {needOrigin && gpsUsable && (
          <button type="button" className="koe-btn" onClick={() => askGps((loc) => void send("Saio daqui, da minha localização", loc))}>
            Sair da minha localização
          </button>
        )}

        {routes.length > 0 && answer?.request && (
          <section className="koe-results" aria-label="Rotas encontradas">
            <div className="koe-fromto">
              <span className="koe-chip static">De: {placeName(answer.request.origin.name, "Você")}</span>
              <span className="koe-chip static">Para: {placeName(answer.request.destination.name, "Destino")}</span>
            </div>
            {answer.sources.signals === "stub" && <Simulado>Bloqueios e riscos desta versão são dados de exemplo, não informação ao vivo.</Simulado>}
            {closuresCount > 0 && (
              <p className="koe-alert">
                <span className="koe-dot bad" aria-hidden="true" />
                {closuresCount === 1 ? "1 interdição no caminho." : `${closuresCount} interdições no caminho.`} As rotas já desviam.
              </p>
            )}
            {activeRoute && (
              <div className="koe-map-block">
                {routes.length > 1 && (
                  <div className="koe-map-tabs" role="tablist" aria-label="Rota exibida no mapa">
                    {routes.map(({ route, categories }) => {
                      const active = route.id === activeRoute.id;
                      return (
                        <button
                          key={route.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          className={`koe-map-tab ${active ? "on" : ""}`}
                          onClick={() => setSelectedId(route.id)}
                        >
                          {categories.map((c) => CATEGORY_LABEL[c]).join(" · ")}
                        </button>
                      );
                    })}
                  </div>
                )}
                <RouteMap
                  route={activeRoute}
                  alternatives={allRoutes}
                  origin={answer.request.origin}
                  destination={answer.request.destination}
                  avoidedClosures={answer.avoidedClosures}
                  size="compact"
                  onSelectRoute={(r) => setSelectedId(r.id)}
                />
              </div>
            )}
            <ul className="koe-cards">
              {routes.map(({ route, categories }) => (
                <li key={route.id}>
                  <button
                    type="button"
                    className={`koe-card ${activeRoute?.id === route.id ? "selected" : ""}`}
                    onMouseEnter={() => setSelectedId(route.id)}
                    onClick={() => onOpen(route)}
                  >
                    <span className="koe-card-kicker">{categories.map((c) => CATEGORY_LABEL[c]).join(" · ")}</span>
                    <span className="koe-card-main">
                      <strong>{minutes(route.durationSeconds)}</strong>
                      <span className="koe-fare">{fare(route.fareCents)}</span>
                    </span>
                    <span className="koe-legs">
                      {rideLegs(route.segments).map((l) => (
                        <Badge key={l.key} code={lineLabel(l.first)} {...lineColor(l.first)} />
                      ))}
                      <span className="koe-walk">{minutes(walkSeconds(route.segments))} a pé</span>
                    </span>
                    {route.reasons[0] && <span className="koe-reason">{route.reasons[0]}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {answer?.status === "routes" && routes.length === 0 && lastIsKoe && <p className="koe-note">Não achei caminho de transporte público para esse trajeto agora.</p>}
        <div ref={endRef} />
      </main>
    </>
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
