"use client";

import { useEffect, useState } from "react";
import { Close, Simulado } from "./ui";

type Summary = { id: string; time: string; days: string; target: string; on: boolean };
export type Settings = {
  on: Record<"wa" | "waHours" | "push" | "avoid" | "access" | "bigText" | "loc" | "nearRoutes" | "dark", boolean>;
  summaries: Summary[];
  walk: number;
  modes: Record<"bus" | "metro" | "vlt" | "trem", boolean>;
};

export const DEFAULT_SETTINGS: Settings = {
  on: { wa: true, waHours: true, push: true, avoid: true, access: false, bigText: false, loc: true, nearRoutes: true, dark: false },
  summaries: [
    { id: "s1", time: "7:00", days: "Seg a sex", target: "Ir pro trabalho", on: true },
    { id: "s2", time: "17:30", days: "Seg a sex", target: "Voltar pra casa", on: true },
    { id: "s3", time: "12:30", days: "Ter e qui", target: "Ir pra faculdade", on: false },
  ],
  walk: 1,
  modes: { bus: true, metro: true, vlt: true, trem: false },
};

const WALKS = ["5 min a pé", "10 min a pé", "15 min a pé", "20 min a pé"];
const MODE_NAMES = { bus: "Ônibus", metro: "Metrô", vlt: "VLT", trem: "Trem" } as const;

function Switch({ on, label, onFlip, small }: { on: boolean; label: string; onFlip: () => void; small?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onFlip} className={`koe-switch ${on ? "on" : ""} ${small ? "small" : ""}`}>
      <span />
    </button>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="koe-row">
      <span className="koe-row-text">
        <span className="koe-row-label">{label}</span>
        {hint && <span className="koe-row-hint">{hint}</span>}
      </span>
      {children}
    </div>
  );
}

export function Ajustes({ settings, onChange, onBairros }: { settings: Settings; onChange: (s: Settings) => void; onBairros: () => void }) {
  const [fresh, setFresh] = useState("");
  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => setFresh(""), 1300);
    return () => clearTimeout(t);
  }, [fresh]);
  const s = settings;
  const flip = (k: keyof Settings["on"]) => onChange({ ...s, on: { ...s.on, [k]: !s.on[k] } });
  const sw = (k: keyof Settings["on"], label: string, hint?: string) => (
    <Row label={label} hint={hint}>
      <Switch on={!!s.on[k]} label={label} onFlip={() => flip(k)} />
    </Row>
  );

  return (
    <>
      <header className="koe-header koe-header-plain">
        <h1 className="koe-page-title">Ajustes</h1>
        <p className="koe-page-sub">Avisos, jeito de andar e o app</p>
      </header>
      <main className="koe-main koe-main-grid">
        <Simulado>Estes ajustes ficam salvos neste aparelho. Os avisos pelo WhatsApp ainda não usam estas escolhas.</Simulado>

        <section className="koe-group">
          <div className="koe-group-head">
            <h2>WhatsApp</h2>
            {s.on.wa && <span className="koe-pill">Conectado</span>}
          </div>
          <div className="koe-group-body">
            <Row label="(21) 9••••-••12" hint="Número que recebe os avisos" />
            {sw("wa", "Avisar quando uma rota salva tiver problema", "Interdição, desvio, alagamento ou risco alto")}
            {sw("waHours", "Só nos horários das minhas rotas", "Ex.: seg a sex, 7h às 9h")}
            <Row label="Resumos" hint="Como estão suas rotas antes de sair" />
            {s.summaries.map((m) => (
              <div key={m.id} className={`koe-summary ${m.id === fresh ? "flash" : ""}`}>
                <strong>{m.time}</strong>
                <span className="koe-row-text">
                  <span className="koe-row-label">{m.days}</span>
                  <span className="koe-row-hint">{m.target}</span>
                </span>
                <Switch small on={m.on} label={`Resumo das ${m.time}`} onFlip={() => onChange({ ...s, summaries: s.summaries.map((x) => (x.id === m.id ? { ...x, on: !x.on } : x)) })} />
                <button type="button" className="koe-icon-btn" aria-label={`Remover resumo das ${m.time}`} onClick={() => onChange({ ...s, summaries: s.summaries.filter((x) => x.id !== m.id) })}>
                  <Close />
                </button>
              </div>
            ))}
            <div className="koe-row-pad">
              <button
                type="button"
                className="koe-btn dashed"
                onClick={() => {
                  const id = `s${Date.now()}`;
                  onChange({ ...s, summaries: [...s.summaries, { id, time: "21:00", days: "Todos os dias", target: "Todas as rotas", on: true }] });
                  setFresh(id);
                }}
              >
                Adicionar horário de resumo
              </button>
            </div>
          </div>
        </section>

        <section className="koe-group">
          <div className="koe-group-head">
            <h2>Como eu ando</h2>
          </div>
          <div className="koe-group-body">
            {sw("avoid", "Evitar áreas de risco alto", "Mostra um caminho alternativo quando houver")}
            <Row label="Priorizar caminhos com no máximo" hint="de caminhada no total. Se não der, o app avisa.">
              <button type="button" className="koe-value" onClick={() => onChange({ ...s, walk: (s.walk + 1) % WALKS.length })}>
                {WALKS[s.walk]}
              </button>
            </Row>
            <Row label="Meios que eu uso" />
            <div className="koe-chips koe-row-pad">
              {(Object.keys(MODE_NAMES) as (keyof typeof MODE_NAMES)[]).map((k) => (
                <button key={k} type="button" aria-pressed={s.modes[k]} className={`koe-toggle ${s.modes[k] ? "on" : ""}`} onClick={() => onChange({ ...s, modes: { ...s.modes, [k]: !s.modes[k] } })}>
                  {MODE_NAMES[k]}
                </button>
              ))}
            </div>
            {sw("access", "Rotas acessíveis", "Prefere elevador e evita escadas")}
            <button type="button" className="koe-row koe-row-link" onClick={onBairros}>
              <span className="koe-row-text">
                <span className="koe-row-label">Meus bairros</span>
                <span className="koe-row-hint">Botafogo, Centro, Tijuca e vizinhos</span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
            {sw("nearRoutes", "Incluir bairros no caminho das minhas rotas", "Ex.: Flamengo, Catete e Glória, no caminho do trabalho")}
          </div>
        </section>

        <section className="koe-group">
          <div className="koe-group-head">
            <h2>App</h2>
          </div>
          <div className="koe-group-body">
            {sw("dark", "Tema escuro", "Noite carioca: fundo escuro, mesmas cores das linhas")}
            {sw("push", "Notificações no celular")}
            {sw("bigText", "Texto maior")}
            {sw("loc", "Usar minha localização", "Para achar pontos perto de você")}
          </div>
        </section>
        <p className="koe-note">Koé · versão de demonstração.</p>
      </main>
    </>
  );
}
