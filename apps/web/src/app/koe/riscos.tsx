"use client";

import { useEffect, useState } from "react";
import type { Closure } from "@/domain/types";

type Alert = { eventId: string; line: string; kind: string; text: string; publishedAt: string };
type Data = { alerts: Alert[]; closures: Closure[] } | "loading" | "error";

const KIND_LABEL: Record<string, string> = {
  atraso: "ATRASO",
  viagem_nao_saiu: "VIAGEM NÃO SAIU",
  desvio: "DESVIADA",
  comboio: "COMBOIO",
  buraco: "BURACO NA VIA",
  interdicao: "INTERDITADA",
};

function time(iso?: string) {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
}

/** Avisos aprovados pelo Gestor Público e interdições ativas: dados reais da API. */
export function Riscos() {
  const [data, setData] = useState<Data>("loading");

  async function load() {
    setData("loading");
    try {
      const [a, c] = await Promise.all([fetch("/api/alerts", { cache: "no-store" }), fetch("/api/closures", { cache: "no-store" })]);
      if (!a.ok || !c.ok) throw new Error("http");
      const alerts = ((await a.json()) as { alerts: Alert[] }).alerts;
      const closures = ((await c.json()) as { closures: Closure[] }).closures;
      setData({ alerts, closures });
    } catch {
      setData("error");
    }
  }
  useEffect(() => {
    void load();
  }, []);

  return (
    <>
      <header className="koe-header koe-header-plain">
        <h1 className="koe-page-title">Riscos e avisos</h1>
        <p className="koe-page-sub">Interdições e avisos aprovados pela Prefeitura</p>
      </header>
      <main className="koe-main">
        {data === "loading" && <p className="koe-note">Carregando avisos…</p>}
        {data === "error" && (
          <div className="koe-panel">
            <p className="koe-note">Não consegui carregar os avisos agora.</p>
            <button type="button" className="koe-btn" onClick={() => void load()}>
              Tentar de novo
            </button>
          </div>
        )}
        {typeof data === "object" && (
          <>
            <section className="koe-section">
              <div className="koe-section-head">
                <h2>Interdições ativas</h2>
                <span className="koe-count">{data.closures.length}</span>
              </div>
              {data.closures.length === 0 && <p className="koe-note koe-boxed">Nenhuma interdição ativa agora. As rotas seguem normais.</p>}
              {data.closures.map((c) => (
                <article key={c.id} className="koe-risk">
                  <span className="koe-status" style={{ color: "var(--koe-ink-bad)" }}>
                    <span className="koe-dot bad pulse" aria-hidden="true" />
                    INTERDITADA
                  </span>
                  <span className="koe-risk-text">{c.reason}</span>
                  <span className="koe-risk-meta">
                    {c.modes.map((m) => ({ bus: "Ônibus", metro: "Metrô", vlt: "VLT", walk: "A pé" })[m]).join(", ")}
                    {c.endsAt ? ` · até ${time(c.endsAt)}` : ""}
                    {c.kind === "operator" ? " · aprovada por operador" : " · prevista"}
                  </span>
                </article>
              ))}
            </section>
            <section className="koe-section">
              <div className="koe-section-head">
                <h2>Avisos</h2>
                <span className="koe-count">{data.alerts.length}</span>
              </div>
              {data.alerts.length === 0 && <p className="koe-note koe-boxed">Nenhum aviso publicado agora.</p>}
              {data.alerts.map((a) => (
                <article key={a.eventId} className="koe-risk">
                  <span className="koe-status" style={{ color: a.kind === "interdicao" ? "var(--koe-ink-bad)" : a.kind === "desvio" ? "var(--koe-ink-detour)" : "var(--koe-ink-slow)" }}>
                    <span className="koe-dot" style={{ background: a.kind === "interdicao" ? "#e5432d" : a.kind === "desvio" ? "#b4237a" : "#d9a400" }} aria-hidden="true" />
                    {KIND_LABEL[a.kind] ?? a.kind.toUpperCase()} · linha {a.line}
                  </span>
                  <span className="koe-risk-text">{a.text}</span>
                  <span className="koe-risk-meta">Publicado às {time(a.publishedAt)}</span>
                </article>
              ))}
            </section>
            <p className="koe-note">As rotas do Koé já desviam das interdições desta lista.</p>
          </>
        )}
      </main>
    </>
  );
}
