"use client";

import { useState } from "react";
import type { ChatResponse, RankedRoute, RouteSegment } from "@/domain/types";
import { RouteMap } from "./route-map";
import { Simulado } from "./ui";
import { CATEGORY_LABEL, fare, lineColor, lineLabel, lineShape, middleStops, minutes, modeName, placeName, toLegs, walkSeconds } from "./format";

function endName(segment: RouteSegment, end: "from" | "to", fallback: string): string {
  return placeName(segment[end].name, fallback);
}

/** Tira de `reasons` só a espera do primeiro embarque ("Próximo 232 passa em 1 min em Ponto X (...)"), sem a fonte. */
function nextArrival(reasons: readonly string[]): { line: string; wait: string; stop: string } | null {
  for (const r of reasons) {
    const m = /^Próximo (.+?) passa em (.+?) em (.+?) \(/.exec(r);
    if (m) return { line: m[1]!, wait: m[2]!, stop: m[3]! };
  }
  return null;
}

export function RouteDetail({ route, answer, onBack, onStart, onSave, saved }: { route: RankedRoute; answer: ChatResponse; onBack: () => void; onStart: () => void; onSave: () => void; saved: boolean }) {
  const origin = placeName(answer.request?.origin.name, "Você");
  const destination = placeName(answer.request?.destination.name, "Destino");
  const segs = route.segments;
  const legs = toLegs(segs);
  const transfers = Math.max(0, legs.filter((l) => l.first.mode !== "walk").length - 1);
  const nextBus = nextArrival(route.reasons);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  return (
    <>
      <header className="koe-header">
        <div className="koe-header-row start">
          <button type="button" className="koe-back" onClick={onBack} aria-label="Voltar para as rotas">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m15 6-6 6 6 6" />
            </svg>
          </button>
          <h1 className="koe-route-title" aria-label={`De ${origin} para ${destination}`}>
            <span>{origin}</span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 4v16M6 14l6 6 6-6" />
            </svg>
            <span>{destination}</span>
          </h1>
        </div>
        <dl className="koe-stats">
          <div>
            <dt>Tempo</dt>
            <dd>{minutes(route.durationSeconds)}</dd>
          </div>
          <div>
            <dt>Passagem</dt>
            <dd>{fare(route.fareCents)}</dd>
          </div>
          <div>
            <dt>A pé</dt>
            <dd>{minutes(walkSeconds(segs))}</dd>
          </div>
        </dl>
      </header>

      <main className="koe-main koe-main-route">
        <p className="koe-card-kicker">
          {CATEGORY_LABEL[route.category]} · {transfers === 0 ? "sem baldeação" : transfers === 1 ? "1 baldeação" : `${transfers} baldeações`}
        </p>
        {answer.sources.signals === "stub" && <Simulado>Bloqueios e riscos desta versão são dados de exemplo, não informação ao vivo.</Simulado>}

        <RouteMap
          route={route}
          origin={answer.request?.origin}
          destination={answer.request?.destination}
          avoidedClosures={answer.avoidedClosures}
          size="tall"
        />

        <ol className="koe-diagram" aria-label="Passo a passo">
          {legs.map((leg, i) => {
            const s = leg.first;
            const c = lineColor(s);
            const first = i === 0;
            const middle = middleStops(leg);
            return (
              <li key={leg.key} className="koe-step">
                <div className="koe-stop">
                  <span className="koe-node" style={{ borderColor: first ? "var(--koe-primary)" : s.mode === "walk" ? "#9396b3" : c.bg }} />
                  <span className="koe-stop-name">{first ? origin : endName(s, "from", "Parada")}</span>
                </div>
                <div className="koe-leg">
                  <span className={`koe-rail ${lineShape(s.mode)}`} style={s.mode === "walk" ? undefined : { background: c.bg }} />
                  <div className="koe-leg-text">
                    {s.mode === "walk" ? (
                      <span>Ande {minutes(leg.durationSeconds)}</span>
                    ) : (
                      <>
                        <span className="koe-leg-head">
                          <span className="koe-badge" style={{ background: c.bg, color: c.ink }}>
                            {lineLabel(s)}
                          </span>
                          {modeName(s.mode)} · {minutes(leg.durationSeconds)}
                        </span>
                        <span className="koe-leg-sub">
                          {leg.hops === 1 ? "1 parada" : `${leg.hops} paradas`} · desça em {endName(leg.last, "to", "parada seguinte")}
                        </span>
                        {middle.length > 0 && (
                          <>
                            <button type="button" className="koe-stops-toggle" aria-expanded={!!open[leg.key]} onClick={() => setOpen((o) => ({ ...o, [leg.key]: !o[leg.key] }))}>
                              {open[leg.key] ? "Esconder paradas" : middle.length === 1 ? "Ver 1 parada no caminho" : `Ver ${middle.length} paradas no caminho`}
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={open[leg.key] ? "up" : ""}>
                                <path d="m6 9 6 6 6-6" />
                              </svg>
                            </button>
                            {open[leg.key] && (
                              <ol className="koe-stops-list" style={{ ["--line" as string]: c.bg }}>
                                {middle.map((stop, j) => (
                                  <li key={`${stop.stopId}-${j}`}>{placeName(stop.name, "Parada")}</li>
                                ))}
                              </ol>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
          <li className="koe-step">
            <div className="koe-stop">
              <span className="koe-node end" />
              <span className="koe-stop-name">{destination}</span>
            </div>
          </li>
        </ol>

        <section className="koe-why">
          <h2>Por que esta rota</h2>
          <ul>
            {nextBus && (
              <li>
                <strong>
                  {nextBus.line} chega no ponto em {nextBus.wait}
                </strong>{" "}
                ({nextBus.stop})
              </li>
            )}
            <li>Passagem: {fare(route.fareCents)}</li>
            <li suppressHydrationWarning>
              Chegada prevista às{" "}
              {new Date(Date.now() + route.durationSeconds * 1000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })}{" "}
              ({minutes(route.durationSeconds)} de viagem)
            </li>
          </ul>
        </section>
      </main>
      <div className="koe-footer">
        <button type="button" className="koe-btn ghost" onClick={onSave} disabled={saved}>
          {saved ? "Salva" : "Salvar rota"}
        </button>
        <button type="button" className="koe-btn accent" onClick={onStart}>
          Começar viagem
        </button>
      </div>
    </>
  );
}
