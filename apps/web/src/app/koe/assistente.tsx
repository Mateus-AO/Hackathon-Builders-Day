"use client";

import { useEffect, useRef, useState } from "react";
import { MODE_NAMES, WALKS, type Settings } from "./settings";
import { Back } from "./ui";

type Mode = keyof Settings["modes"];
type Answers = { alerts?: "any" | "hours" | "none"; walk?: number; modes?: Mode[]; access?: boolean; bigText?: boolean };
type Step = { key: keyof Answers; ask: string; multi?: boolean; options: { label: string; value: unknown }[] };

/** Perguntas do assistente de ajustes. Regras simples, sem modelo: cada resposta liga ou desliga ajustes. */
const STEPS: Step[] = [
  {
    key: "alerts",
    ask: "Oi! Vou deixar o koé do seu jeito. Primeiro: quando você quer receber avisos das suas rotas no WhatsApp?",
    options: [
      { label: "Só perto da hora de sair", value: "hours" },
      { label: "A qualquer hora", value: "any" },
      { label: "Não quero avisos", value: "none" },
    ],
  },
  {
    key: "walk",
    ask: "Quanto tempo você topa andar, somando todos os trechos a pé?",
    options: WALKS.map((w, i) => ({ label: `Até ${w}`, value: i })),
  },
  {
    key: "modes",
    ask: "Quais transportes você usa? Pode marcar mais de um.",
    multi: true,
    options: (Object.keys(MODE_NAMES) as Mode[]).map((m) => ({ label: MODE_NAMES[m], value: m })),
  },
  {
    key: "access",
    ask: "Você precisa de rotas com elevador ou rampa, sem escadas?",
    options: [
      { label: "Sim, preciso", value: true },
      { label: "Não preciso", value: false },
    ],
  },
  {
    key: "bigText",
    ask: "Por último: prefere as letras do app maiores?",
    options: [
      { label: "Sim, maiores", value: true },
      { label: "Do jeito que está", value: false },
    ],
  },
];

function apply(base: Settings, a: Answers): Settings {
  const modes = a.modes?.length ? Object.fromEntries((Object.keys(base.modes) as Mode[]).map((m) => [m, a.modes!.includes(m)])) : base.modes;
  return {
    ...base,
    walk: a.walk ?? base.walk,
    modes: modes as Settings["modes"],
    on: {
      ...base.on,
      wa: a.alerts ? a.alerts !== "none" : base.on.wa,
      waHours: a.alerts ? a.alerts === "hours" : base.on.waHours,
      access: a.access ?? base.on.access,
      bigText: a.bigText ?? base.on.bigText,
    },
  };
}

function summary(a: Answers): string[] {
  const out: string[] = [];
  if (a.alerts === "none") out.push("Avisos no WhatsApp desligados");
  if (a.alerts === "any") out.push("Avisos no WhatsApp a qualquer hora");
  if (a.alerts === "hours") out.push("Avisos no WhatsApp só perto da hora de sair");
  if (a.walk !== undefined) out.push(`Tempo máximo a pé: ${WALKS[a.walk]}`);
  if (a.modes?.length) out.push(`Transportes: ${a.modes.map((m) => MODE_NAMES[m]).join(", ")}`);
  if (a.access !== undefined) out.push(a.access ? "Rotas acessíveis ligadas" : "Rotas acessíveis desligadas");
  if (a.bigText !== undefined) out.push(a.bigText ? "Letras maiores" : "Letras no tamanho normal");
  return out;
}

export function Assistente({ settings, onDone }: { settings: Settings; onDone: (next: Settings | null) => void }) {
  const [answers, setAnswers] = useState<Answers>({});
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<Mode[]>((Object.keys(settings.modes) as Mode[]).filter((m) => settings.modes[m]));
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [step]);

  const done = step >= STEPS.length;
  const current = STEPS[step];

  function answer(key: keyof Answers, value: unknown) {
    setAnswers((a) => ({ ...a, [key]: value }));
    setStep((n) => n + 1);
  }

  const labelOf = (s: Step) => {
    const v = answers[s.key];
    if (s.multi) return (v as Mode[] | undefined)?.map((m) => MODE_NAMES[m]).join(", ");
    return s.options.find((o) => o.value === v)?.label;
  };

  return (
    <>
      <header className="koe-header">
        <div className="koe-header-row start">
          <button type="button" className="koe-back" onClick={() => onDone(null)} aria-label="Voltar aos ajustes sem salvar">
            <Back />
          </button>
          <span className="koe-header-title">Ajustar conversando</span>
        </div>
        <p className="koe-page-sub">5 perguntas. Você pode mudar tudo depois.</p>
      </header>
      <main className="koe-main">
        <ol className="koe-turns" aria-label="Conversa com o assistente">
          {STEPS.slice(0, step + 1).map((s, i) => (
            <li key={s.key} style={{ display: "contents" }}>
              <p className="koe-bubble koe">{s.ask}</p>
              {i < step && <p className="koe-bubble user">{labelOf(s)}</p>}
            </li>
          ))}
          {done && (
            <li style={{ display: "contents" }}>
              <div className="koe-bubble koe">
                Pronto! Ficou assim:
                <ul className="koe-agent-list">
                  {summary(answers).map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </div>
            </li>
          )}
        </ol>

        {!done && current && !current.multi && (
          <div className="koe-chips">
            {current.options.map((o) => (
              <button key={o.label} type="button" className="koe-chip" onClick={() => answer(current.key, o.value)}>
                {o.label}
              </button>
            ))}
          </div>
        )}
        {!done && current?.multi && (
          <div className="koe-panel">
            <div className="koe-chips">
              {current.options.map((o) => {
                const m = o.value as Mode;
                const on = picked.includes(m);
                return (
                  <button key={o.label} type="button" aria-pressed={on} className={`koe-toggle ${on ? "on" : ""}`} onClick={() => setPicked(on ? picked.filter((x) => x !== m) : [...picked, m])}>
                    {o.label}
                  </button>
                );
              })}
            </div>
            <button type="button" className="koe-btn" disabled={!picked.length} onClick={() => answer("modes", picked)}>
              Continuar
            </button>
          </div>
        )}
        {done && (
          <div className="koe-agent-actions">
            <button type="button" className="koe-btn ghost" onClick={() => { setAnswers({}); setStep(0); }}>
              Refazer
            </button>
            <button type="button" className="koe-btn accent" onClick={() => onDone(apply(settings, answers))}>
              Salvar ajustes
            </button>
          </div>
        )}
        <div ref={endRef} />
      </main>
    </>
  );
}
