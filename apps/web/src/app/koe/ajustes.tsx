"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { Assistente } from "./assistente";
import { MODE_NAMES, THEMES, WALKS, type Settings } from "./settings";
import { Close, Simulado } from "./ui";

export { DEFAULT_SETTINGS, MODE_NAMES, WALKS, type Settings } from "./settings";

/** Textos do (i) de cada ajuste. */
const INFO = {
  number: "O koé tem integração completa com o WhatsApp: você pede rotas por mensagem e recebe avisos de interdição, desvio e atraso nas suas rotas sem abrir o app. Mande \"avisar\" para começar e \"parar\" para sair quando quiser.",
  wa: "Quando uma rota de Minhas rotas for afetada por interdição, desvio, alagamento ou risco alto, o koé manda uma mensagem com o problema e uma alternativa.",
  waHours: "Ligado: os avisos só chegam nas horas em que você costuma usar cada rota salva. Por exemplo, \"Ir pro trabalho\" de seg a sex, das 7h às 9h. Fora disso, o koé não te incomoda. Desligado: você recebe qualquer aviso, a qualquer hora.",
  summaries: "Uma mensagem no horário que você escolher, contando como estão suas rotas antes de você sair de casa.",
  avoid: "Quando um trecho passa por uma área com alerta de risco alto, o koé procura um caminho que desvie dela e mostra as duas opções.",
  walk: "O koé dá preferência a rotas em que a caminhada, somando todos os trechos a pé, cabe nesse tempo. Se nenhuma couber, ele mostra a melhor opção e avisa quanto você vai andar.",
  modes: "O koé só monta rotas com os transportes marcados aqui.",
  access: "Dá preferência a estações com elevador ou rampa e a ônibus com piso baixo. Esses dados vêm do GTFS oficial: o campo de acessibilidade de cada parada e de cada viagem. Onde a informação não existir, a rota mostra um aviso. Ainda não vale nesta versão de demonstração.",
  bairros: "Os avisos e as áreas de risco mostrados no app se concentram nesses bairros e nos vizinhos deles.",
  nearRoutes: "Inclui também os bairros por onde suas rotas salvas passam. Por exemplo, Flamengo, Catete e Glória no caminho de Botafogo para a Lapa.",
  theme: "Claro é o padrão. Noite carioca deixa o fundo azul-noite com o roxo do koé em destaque. Escuro usa um fundo quase preto, que cansa menos a vista e gasta menos bateria. As cores das linhas e dos alertas continuam as oficiais em todos.",
  nearby: "Além dos bairros que você marcou, o koé também avisa sobre os bairros vizinhos a eles.",
  push: "Avisos do koé direto na tela do celular, além do WhatsApp.",
  bigText: "Aumenta o tamanho das letras em todo o app, para quem lê melhor com fonte grande.",
  loc: "Usa o GPS para mostrar pontos perto de você e para servir de origem quando você não disser de onde sai.",
} as const;

function Switch({ on, label, onFlip, small }: { on: boolean; label: string; onFlip: () => void; small?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onFlip} className={`koe-switch ${on ? "on" : ""} ${small ? "small" : ""}`}>
      <span />
    </button>
  );
}

/** Linha de ajuste: o (i) à esquerda do título abre um balão com a explicação. */
function Row({ label, info, value, children, onClick }: { label: string; info?: string; value?: string; children?: ReactNode; onClick?: () => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const inner = (
    <>
      <span className="koe-row-label">{label}</span>
      {value && <span className="koe-row-hint">{value}</span>}
    </>
  );
  return (
    <div className="koe-row-wrap">
      <div className="koe-row">
        {info && (
          <button type="button" className={`koe-info ${open ? "on" : ""}`} aria-label={`Sobre: ${label}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
            i
          </button>
        )}
        {onClick ? (
          <button type="button" className="koe-plain koe-row-text koe-row-click" onClick={onClick}>
            {inner}
          </button>
        ) : (
          <span className="koe-row-text">{inner}</span>
        )}
        {children}
      </div>
      {info && open && (
        <p id={id} className="koe-balloon" role="note">
          {info}
        </p>
      )}
    </div>
  );
}

export function Ajustes({ settings, onChange, onBairros, bairros }: { settings: Settings; onChange: (s: Settings) => void; onBairros: () => void; bairros: string[] }) {
  const [fresh, setFresh] = useState("");
  const [wizard, setWizard] = useState(false);
  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => setFresh(""), 1300);
    return () => clearTimeout(t);
  }, [fresh]);
  const s = settings;
  const flip = (k: keyof Settings["on"]) => onChange({ ...s, on: { ...s.on, [k]: !s.on[k] } });
  const sw = (k: keyof Settings["on"], label: string, info: string) => (
    <Row label={label} info={info}>
      <Switch on={!!s.on[k]} label={label} onFlip={() => flip(k)} />
    </Row>
  );

  if (wizard) {
    return (
      <Assistente
        settings={s}
        onDone={(next) => {
          if (next) onChange(next);
          setWizard(false);
        }}
      />
    );
  }

  return (
    <>
      <header className="koe-header koe-header-plain">
        <h1 className="koe-page-title">Ajustes</h1>
        <p className="koe-page-sub">Avisos, jeito de andar e o app</p>
      </header>
      <main className="koe-main koe-main-grid">
        <button type="button" className="koe-agent-cta" onClick={() => setWizard(true)}>
          <span className="koe-agent-icon" aria-hidden="true">
            ✦
          </span>
          <span className="koe-row-text">
            <span className="koe-row-label">Ajustar conversando</span>
            <span className="koe-row-hint">Responda 5 perguntas rápidas e o koé configura tudo para você</span>
          </span>
          <span aria-hidden="true" className="koe-chev">
            ›
          </span>
        </button>
        <Simulado>Estes ajustes ficam salvos neste aparelho. Os avisos pelo WhatsApp ainda não usam estas escolhas.</Simulado>

        <section className="koe-group">
          <div className="koe-group-head">
            <h2>WhatsApp</h2>
          </div>
          <div className="koe-group-body">
            <Row label="Número de WhatsApp" value="(21) 9••••-••12" info={INFO.number} />
            {sw("wa", "Avisar quando uma rota salva tiver problema", INFO.wa)}
            {sw("waHours", "Avisar só perto da hora de sair", INFO.waHours)}
            <Row label="Resumos diários" info={INFO.summaries} />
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
            {sw("avoid", "Evitar áreas de risco alto", INFO.avoid)}
            <Row label="Tempo máximo a pé" info={INFO.walk}>
              <button type="button" className="koe-value" aria-label={`Tempo máximo a pé: ${WALKS[s.walk]}. Toque para mudar`} onClick={() => onChange({ ...s, walk: (s.walk + 1) % WALKS.length })}>
                {WALKS[s.walk]}
              </button>
            </Row>
            <Row label="Transportes que eu uso" info={INFO.modes} />
            <div className="koe-chips koe-row-pad">
              {(Object.keys(MODE_NAMES) as (keyof typeof MODE_NAMES)[]).map((k) => (
                <button key={k} type="button" aria-pressed={s.modes[k]} className={`koe-toggle ${s.modes[k] ? "on" : ""}`} onClick={() => onChange({ ...s, modes: { ...s.modes, [k]: !s.modes[k] } })}>
                  {MODE_NAMES[k]}
                </button>
              ))}
            </div>
            {sw("access", "Rotas acessíveis", INFO.access)}
            <Row label="Meus bairros" value={bairros.length ? bairros.join(", ") : "Nenhum marcado"} info={INFO.bairros} onClick={onBairros}>
              <span aria-hidden="true" className="koe-chev">
                ›
              </span>
            </Row>
            {sw("nearby", "Incluir bairros vizinhos", INFO.nearby)}
            {sw("nearRoutes", "Incluir bairros no caminho das minhas rotas", INFO.nearRoutes)}
          </div>
        </section>

        <section className="koe-group">
          <div className="koe-group-head">
            <h2>App</h2>
          </div>
          <div className="koe-group-body">
            <Row label="Tema" info={INFO.theme} />
            <div className="koe-row-pad">
              <div className="koe-seg koe-seg-3" role="group" aria-label="Tema">
                {THEMES.map((t) => (
                  <button key={t.id} type="button" aria-pressed={s.theme === t.id} onClick={() => onChange({ ...s, theme: t.id })}>
                    <span className={`koe-theme-dot ${t.id}`} aria-hidden="true" />
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            {sw("bigText", "Letras maiores", INFO.bigText)}
            {sw("push", "Notificações no celular", INFO.push)}
            {sw("loc", "Usar minha localização", INFO.loc)}
          </div>
        </section>
        <p className="koe-note">koé · versão de demonstração.</p>
      </main>
    </>
  );
}
