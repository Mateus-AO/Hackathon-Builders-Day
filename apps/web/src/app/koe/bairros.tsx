"use client";

import { Back } from "./ui";

/** Vizinhos aproximados, para mostrar o que o app inclui junto com cada bairro marcado. */
const BAIRROS: Record<string, string[]> = {
  Botafogo: ["Flamengo", "Humaitá", "Urca", "Laranjeiras"],
  Centro: ["Lapa", "Glória", "Santa Teresa", "Cidade Nova"],
  Tijuca: ["Maracanã", "Vila Isabel", "Grajaú"],
  Copacabana: ["Leme", "Ipanema"],
  Ipanema: ["Leblon", "Copacabana", "Lagoa"],
  "Barra da Tijuca": ["Recreio", "Jacarepaguá"],
  Méier: ["Engenho de Dentro", "Cachambi"],
  Madureira: ["Cascadura", "Oswaldo Cruz"],
};

export function Bairros({ selected, onChange, onBack }: { selected: string[]; onChange: (b: string[]) => void; onBack: () => void }) {
  const near = [...new Set(selected.flatMap((b) => BAIRROS[b] ?? []))].filter((b) => !selected.includes(b));
  return (
    <>
      <header className="koe-header">
        <div className="koe-header-row start">
          <button type="button" className="koe-back" onClick={onBack} aria-label="Voltar aos ajustes">
            <Back />
          </button>
          <span className="koe-header-title">Meus bairros</span>
        </div>
        <p className="koe-page-sub">Os avisos e as áreas de risco filtram por estes bairros e pelos vizinhos.</p>
      </header>
      <main className="koe-main">
        <div className="koe-chips">
          {Object.keys(BAIRROS).map((b) => {
            const on = selected.includes(b);
            return (
              <button key={b} type="button" aria-pressed={on} className={`koe-toggle ${on ? "on" : ""}`} onClick={() => onChange(on ? selected.filter((x) => x !== b) : [...selected, b])}>
                {b}
              </button>
            );
          })}
        </div>
        {near.length > 0 && (
          <section className="koe-panel">
            <h2>Também incluídos, por serem vizinhos</h2>
            <p className="koe-note">{near.join(", ")}</p>
          </section>
        )}
      </main>
    </>
  );
}
