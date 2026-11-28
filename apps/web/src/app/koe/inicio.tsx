"use client";

import { useState } from "react";
import { EXAMPLE_STOPS, hasExampleTrips, type SavedTrip } from "./examples";
import { KoeLogo } from "./logo";
import type { Gps } from "./use-chat";
import { ArrowRight, CodeBadge, Icon, Simulado, TRIP_ICONS } from "./ui";

type Mode = "all" | "bus" | "metro" | "vlt";
const MODES: { id: Mode; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "bus", label: "Ônibus" },
  { id: "metro", label: "Metrô" },
  { id: "vlt", label: "VLT" },
];

const STATUS_STYLE = {
  INTERDITADA: { dot: "#e5432d", ink: "var(--koe-ink-bad)", pulse: true },
  DESVIADA: { dot: "#b4237a", ink: "var(--koe-ink-detour)", pulse: false },
  ATRASO: { dot: "#d9a400", ink: "var(--koe-ink-slow)", pulse: false },
} as const;

export function Inicio({
  trips,
  gps,
  onSearch,
  onOpenTrip,
  onEditTrips,
  onGps,
}: {
  trips: SavedTrip[];
  gps: Gps;
  onSearch: () => void;
  onOpenTrip: (trip: SavedTrip, alternative: boolean) => void;
  onEditTrips: () => void;
  onGps: () => void;
}) {
  const [mode, setMode] = useState<Mode>("all");
  const stops = EXAMPLE_STOPS.filter((s) => mode === "all" || s.mode === mode);
  const where = gps.state === "on" ? (gps.inRio ? "Sua localização" : "Fora do Rio") : gps.state === "asking" ? "Localizando…" : "Usar localização";

  return (
    <>
      <header className="koe-hero">
        <div className="koe-header-row">
          <span className="koe-hero-logo">
            <KoeLogo height={30} />
          </span>
          <button type="button" className="koe-where" onClick={onGps}>
            <span className={`koe-dot ${gps.state === "on" && gps.inRio ? "on" : ""}`} aria-hidden="true" />
            {where}
          </button>
        </div>
        <h1>Para onde você vai?</h1>
        <button type="button" className="koe-fake-search" onClick={onSearch}>
          <span>Ex.: quero ir pra Lapa</span>
          <span className="koe-send">
            <ArrowRight />
          </span>
        </button>
      </header>

      <main className="koe-main koe-main-hero">
        <section className="koe-section">
          <div className="koe-section-head">
            <h2>Minhas rotas</h2>
            <button type="button" className="koe-link" onClick={onEditTrips}>
              Editar
            </button>
          </div>
          {hasExampleTrips(trips) && <Simulado>Rotas, pontos e horários de exemplo, não ao vivo. Ao abrir uma rota, a busca é real.</Simulado>}
          {trips.length === 0 && <p className="koe-note">Nenhuma rota salva. Salve uma em Minhas rotas.</p>}
          {trips.map((t, i) =>
            t.problem ? (
              <div key={t.id} className="koe-trip bad" style={{ animationDelay: `${40 + i * 60}ms` }}>
                <div className="koe-trip-row">
                  <span className="koe-trip-icon bad">
                    <Icon>
                      <path d={TRIP_ICONS[t.kind]} />
                    </Icon>
                  </span>
                  <span className="koe-trip-text">
                    <span className="koe-trip-name">{t.name}</span>
                    <span className="koe-problem">
                      <span className="koe-dot bad pulse" aria-hidden="true" />
                      {t.problem}
                    </span>
                  </span>
                </div>
                <button type="button" className="koe-btn" onClick={() => onOpenTrip(t, true)}>
                  Ver alternativa
                </button>
              </div>
            ) : (
              <button key={t.id} type="button" className="koe-trip" style={{ animationDelay: `${40 + i * 60}ms` }} onClick={() => onOpenTrip(t, false)}>
                <span className="koe-trip-row">
                  <span className="koe-trip-icon">
                    <Icon>
                      <path d={TRIP_ICONS[t.kind]} />
                    </Icon>
                  </span>
                  <span className="koe-trip-text">
                    <span className="koe-trip-name">{t.name}</span>
                    <span className="koe-trip-sub">
                      {t.codes.map((c) => (
                        <CodeBadge key={c} code={c} />
                      ))}
                      {t.typical}
                    </span>
                  </span>
                  <span className="koe-chev" aria-hidden="true">
                    <ArrowRight />
                  </span>
                </span>
              </button>
            ),
          )}
        </section>

        <section className="koe-section">
          <div role="group" aria-label="Mostrar só" className="koe-seg">
            {MODES.map((m) => (
              <button key={m.id} type="button" aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>
                {m.label}
              </button>
            ))}
          </div>
          <div className="koe-section-head">
            <h2>Perto de você</h2>
          </div>
          {!hasExampleTrips(trips) && <Simulado>Pontos, linhas e horários de exemplo. A previsão ao vivo ainda não está ligada.</Simulado>}
          {stops.map((st, i) => (
            <article key={st.name} className="koe-stopcard" style={{ animationDelay: `${40 + i * 60}ms` }}>
              <div className="koe-stopcard-head">
                <h3>{st.name}</h3>
                <span>{st.dist}</span>
              </div>
              <ul>
                {st.lines.map((ln) => {
                  const s = ln.status ? STATUS_STYLE[ln.status] : null;
                  return (
                    <li key={ln.code + ln.dest}>
                      <CodeBadge code={ln.code} />
                      <span className="koe-stopcard-dest">{ln.dest}</span>
                      {s ? (
                        <span className="koe-status" style={{ color: s.ink }}>
                          <span className={`koe-dot ${s.pulse ? "pulse" : ""}`} style={{ background: s.dot }} aria-hidden="true" />
                          {ln.status}
                        </span>
                      ) : (
                        <span className="koe-eta">
                          <strong>{ln.eta}</strong> min
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </article>
          ))}
          {stops.length === 0 && <p className="koe-note koe-boxed">Nenhuma estação de VLT perto de você. A mais próxima é a Cinelândia, a cerca de 4 km.</p>}
        </section>
      </main>
    </>
  );
}
