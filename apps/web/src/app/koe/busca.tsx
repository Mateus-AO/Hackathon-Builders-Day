"use client";

import { useEffect, useRef, useState } from "react";
import type { RankedRoute } from "@/domain/types";
import { CATEGORY_LABEL, fare, lineColor, lineLabel, minutes, placeName, rideLegs, walkSeconds } from "./format";
import { ArrowRight, Back, Badge, Simulado } from "./ui";
import type { Chat } from "./use-chat";
import { stepLabel } from "./use-progress";

const SUGGESTIONS = ["Quero ir pra Lapa saindo de Botafogo", "Do Maracanã até Copacabana", "Da Central pro Santos Dumont"];

export function Busca({ chat, onBack, onOpen }: { chat: Chat; onBack: () => void; onOpen: (route: RankedRoute) => void }) {
  const { busy, progress, gps, turns, answer, send, askGps } = chat;
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (turns.length === 0) inputRef.current?.focus();
  }, [turns.length]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, answer, busy]);

  const routes = answer?.status === "routes" ? uniqueRoutes(answer.routes) : [];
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
            const t = text;
            setText("");
            void send(t);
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
            {answer.avoidedClosures.length > 0 && (
              <p className="koe-alert">
                <span className="koe-dot bad" aria-hidden="true" />
                {answer.avoidedClosures.length === 1 ? "1 interdição no caminho." : `${answer.avoidedClosures.length} interdições no caminho.`} As rotas já desviam.
              </p>
            )}
            <ul className="koe-cards">
              {routes.map(({ route, categories }) => (
                <li key={route.id}>
                  <button type="button" className="koe-card" onClick={() => onOpen(route)}>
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
