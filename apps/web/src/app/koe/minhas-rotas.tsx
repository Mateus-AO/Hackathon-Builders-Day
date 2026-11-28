"use client";

import { useState } from "react";
import { hasExampleTrips, type SavedTrip } from "./examples";
import { Close, CodeBadge, Icon, Simulado, TRIP_ICONS } from "./ui";

const PRESETS = ["Ir pra academia", "Casa da família", "Ir pro curso"];

export function MinhasRotas({
  trips,
  onChange,
  onOpen,
  fresh,
}: {
  trips: SavedTrip[];
  onChange: (t: SavedTrip[]) => void;
  onOpen: (t: SavedTrip, alternative: boolean) => void;
  fresh: string;
}) {
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [dest, setDest] = useState("");
  const bad = trips.filter((t) => t.problem).length;

  return (
    <>
      <header className="koe-header koe-header-plain">
        <h1 className="koe-page-title">Minhas rotas</h1>
        <p className="koe-page-sub">
          {trips.length === 1 ? "1 rota salva" : `${trips.length} rotas salvas`}
          {bad ? ` · ${bad} com problema agora` : " · tudo normal agora"}
        </p>
      </header>
      <main className="koe-main">
        {hasExampleTrips(trips) && <Simulado>Rotas de exemplo: tempos e alertas destes cartões são fixos, não ao vivo. Ao abrir, a busca é real.</Simulado>}
        <ul className="koe-cards">
          {trips.map((t, i) => (
            <li key={t.id} className={`koe-trip-card ${t.problem ? "bad" : ""} ${t.id === fresh ? "flash" : ""}`} style={{ animationDelay: `${40 + i * 60}ms` }}>
              <div className="koe-trip-row">
                <span className={`koe-trip-icon ${t.problem ? "bad" : ""}`}>
                  <Icon>
                    <path d={TRIP_ICONS[t.kind]} />
                  </Icon>
                </span>
                <button type="button" className="koe-trip-text koe-plain" onClick={() => onOpen(t, false)}>
                  <span className="koe-trip-name">{t.name}</span>
                  <span className="koe-trip-path">{t.path}</span>
                  <span className="koe-trip-sub">
                    {t.codes.map((c) => (
                      <CodeBadge key={c} code={c} />
                    ))}
                    {t.when}
                  </span>
                  {t.problem && (
                    <span className="koe-problem">
                      <span className="koe-dot bad pulse" aria-hidden="true" />
                      {t.problem}
                    </span>
                  )}
                </button>
                <button type="button" className="koe-icon-btn" aria-label={`Remover ${t.name}`} onClick={() => onChange(trips.filter((x) => x.id !== t.id))}>
                  <Close />
                </button>
              </div>
              {t.problem && (
                <button type="button" className="koe-btn" onClick={() => onOpen(t, true)}>
                  Ver alternativa
                </button>
              )}
            </li>
          ))}
        </ul>

        <section className="koe-panel">
          <h2>Nova rota</h2>
          <form
            className="koe-form"
            onSubmit={(e) => {
              e.preventDefault();
              const n = name.trim();
              const f = from.trim();
              const d = dest.trim();
              if (!n || !d) return;
              const origin = f || "Botafogo";
              onChange([...trips, { id: `r${Date.now()}`, kind: "other", name: n, path: `${origin} → ${d}`, query: `De ${origin} para ${d}`, codes: [], when: "Toque para ver as rotas", typical: `até ${d}` }]);
              setName("");
              setFrom("");
              setDest("");
            }}
          >
            <label htmlFor="nome-rota">Nome</label>
            <input id="nome-rota" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Ir pra academia" />
            <div className="koe-chips">
              {PRESETS.map((p) => (
                <button key={p} type="button" className="koe-chip" onClick={() => setName(p)}>
                  {p}
                </button>
              ))}
            </div>
            <label htmlFor="origem-rota">De onde</label>
            <input id="origem-rota" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="Ex.: Botafogo" />
            <label htmlFor="destino-rota">Para onde</label>
            <input id="destino-rota" value={dest} onChange={(e) => setDest(e.target.value)} placeholder="Bairro ou estação" />
            <button type="submit" className="koe-btn accent">
              Salvar rota
            </button>
          </form>
        </section>
        <p className="koe-note">Suas rotas ficam salvas neste aparelho. As rotas e o alerta de alagamento que vêm de início são exemplos.</p>
      </main>
    </>
  );
}
