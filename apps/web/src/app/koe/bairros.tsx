"use client";

import { useState } from "react";
import { Back, Close } from "./ui";

/** Bairros do Rio e seus vizinhos aproximados. A lista de busca é a união das chaves e dos vizinhos. */
const VIZINHOS: Record<string, string[]> = {
  Botafogo: ["Flamengo", "Humaitá", "Urca", "Laranjeiras"],
  Flamengo: ["Catete", "Laranjeiras", "Botafogo", "Glória"],
  Catete: ["Flamengo", "Glória", "Laranjeiras"],
  Laranjeiras: ["Cosme Velho", "Flamengo", "Catete"],
  Centro: ["Lapa", "Glória", "Santa Teresa", "Cidade Nova", "Saúde"],
  Lapa: ["Centro", "Santa Teresa", "Glória"],
  "Santa Teresa": ["Lapa", "Centro", "Rio Comprido"],
  Saúde: ["Gamboa", "Centro", "Santo Cristo"],
  Tijuca: ["Maracanã", "Vila Isabel", "Grajaú", "Praça da Bandeira", "Andaraí"],
  "Vila Isabel": ["Tijuca", "Grajaú", "Maracanã", "Andaraí"],
  Maracanã: ["Tijuca", "São Cristóvão", "Vila Isabel", "Praça da Bandeira"],
  "São Cristóvão": ["Maracanã", "Benfica", "Caju"],
  Copacabana: ["Leme", "Ipanema", "Botafogo"],
  Ipanema: ["Leblon", "Copacabana", "Lagoa"],
  Leblon: ["Ipanema", "Gávea", "Lagoa"],
  Gávea: ["Leblon", "Jardim Botânico", "São Conrado"],
  "Jardim Botânico": ["Lagoa", "Gávea", "Humaitá"],
  "Barra da Tijuca": ["Recreio dos Bandeirantes", "Jacarepaguá", "Itanhangá", "Joá"],
  "Recreio dos Bandeirantes": ["Barra da Tijuca", "Vargem Grande"],
  Jacarepaguá: ["Taquara", "Freguesia", "Barra da Tijuca"],
  Méier: ["Engenho de Dentro", "Cachambi", "Todos os Santos", "Lins de Vasconcelos"],
  "Engenho de Dentro": ["Méier", "Encantado", "Água Santa"],
  Madureira: ["Cascadura", "Oswaldo Cruz", "Vaz Lobo", "Campinho"],
  Penha: ["Olaria", "Brás de Pina", "Vila da Penha"],
  "Ilha do Governador": ["Galeão", "Cacuia", "Jardim Guanabara"],
  Bonsucesso: ["Ramos", "Manguinhos", "Higienópolis"],
  "Campo Grande": ["Santíssimo", "Cosmos", "Senador Vasconcelos"],
  Bangu: ["Padre Miguel", "Realengo", "Senador Camará"],
  Realengo: ["Bangu", "Padre Miguel", "Deodoro"],
};
const TODOS = [...new Set([...Object.keys(VIZINHOS), ...Object.values(VIZINHOS).flat()])].sort((a, b) => a.localeCompare(b, "pt-BR"));
const norm = (t: string) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
const SHORT = 4;

export function Bairros({ selected, onChange, onBack, nearby }: { selected: string[]; onChange: (b: string[]) => void; onBack: () => void; nearby: boolean }) {
  const [query, setQuery] = useState("");
  const [info, setInfo] = useState(false);
  const [all, setAll] = useState(false);

  const q = norm(query);
  const matches = q ? TODOS.filter((b) => !selected.includes(b) && norm(b).includes(q)).slice(0, 6) : [];
  const near = new Map<string, string>();
  for (const b of selected) for (const v of VIZINHOS[b] ?? []) if (!selected.includes(v) && !near.has(v)) near.set(v, b);
  const nearList = [...near.entries()];
  const shown = all ? nearList : nearList.slice(0, SHORT);

  function add(b: string) {
    onChange([...selected, b]);
    setQuery("");
  }

  return (
    <>
      <header className="koe-header">
        <div className="koe-header-row start">
          <button type="button" className="koe-back" onClick={onBack} aria-label="Voltar aos ajustes">
            <Back />
          </button>
          <span className="koe-header-title">Meus bairros</span>
        </div>
        <p className="koe-page-sub">Os avisos e as áreas de risco se concentram nestes bairros.</p>
      </header>
      <main className="koe-main">
        <div className="koe-bairro-search">
          <label className="koe-search koe-search-flat">
            <input
              aria-label="Buscar bairro para adicionar"
              type="search"
              value={query}
              placeholder="Buscar bairro para adicionar"
              autoComplete="off"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches[0]) add(matches[0]);
              }}
            />
          </label>
          {q && (
            <ul className="koe-suggest" aria-label="Bairros encontrados">
              {matches.length ? (
                matches.map((b) => (
                  <li key={b}>
                    <button type="button" onClick={() => add(b)}>
                      <span>{b}</span>
                      <span aria-hidden="true" className="koe-suggest-add">
                        Adicionar
                      </span>
                    </button>
                  </li>
                ))
              ) : (
                <li className="koe-suggest-empty">Nenhum bairro com esse nome.</li>
              )}
            </ul>
          )}
        </div>

        <section className="koe-panel">
          <h2>Marcados</h2>
          {selected.length ? (
            <div className="koe-chips">
              {selected.map((b) => (
                <span key={b} className="koe-toggle on koe-chip-remove">
                  {b}
                  <button type="button" aria-label={`Remover ${b}`} onClick={() => onChange(selected.filter((x) => x !== b))}>
                    <Close />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="koe-note">Nenhum bairro marcado. Busque acima para adicionar.</p>
          )}
        </section>

        {nearby && nearList.length > 0 && (
          <section className="koe-panel koe-near">
            <div className="koe-near-head">
              <button type="button" className={`koe-info ${info ? "on" : ""}`} aria-label="Sobre os bairros próximos" aria-expanded={info} onClick={() => setInfo((o) => !o)}>
                i
              </button>
              <h2>Também inclusos por serem próximos</h2>
            </div>
            {info && (
              <p className="koe-balloon" role="note">
                O koé também avisa sobre os vizinhos dos bairros que você marcou. Dá para desligar isso em Ajustes, em "Incluir bairros vizinhos".
              </p>
            )}
            <ul className="koe-near-list">
              {shown.map(([b, from]) => (
                <li key={b}>
                  <span className="koe-row-label">{b}</span>
                  <span className="koe-row-hint">perto de {from}</span>
                </li>
              ))}
            </ul>
            {nearList.length > SHORT && (
              <button type="button" className="koe-stops-toggle" aria-expanded={all} onClick={() => setAll((a) => !a)}>
                {all ? "Mostrar menos" : `Ver todos (${nearList.length})`}
              </button>
            )}
          </section>
        )}
      </main>
    </>
  );
}
