"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Closure, EventKind, EventRecord, LatLng, SegmentMode } from "@/domain/types";
import { KoeLogo } from "../koe/logo";
import { api, ApiError, demoIso, fmtClock, isReplay, isRule, KIND, rioTime, type Alert, type DecisionInput, type ReplayWindow } from "./api";
import { GestorMap } from "./map";

export type MapShape = { line: string; headsign: string; points: [number, number][] };
export type LineStop = { line: string; id: string; name: string; location: LatLng };

type Theme = "claro" | "escuro" | "sistema";
type Settings = { operator: string; token: string; theme: Theme; minConf: number; minDelay: number; speed: number; lines: string[] };
const DEFAULTS: Settings = { operator: "", token: "", theme: "claro", minConf: 0, minDelay: 3, speed: 10, lines: ["483", "557"] };

const PAGES = [
  { id: "visao-geral", label: "Visão geral", group: "Operação" },
  { id: "triagem", label: "Triagem", group: "Operação" },
  { id: "mapa", label: "Mapa", group: "Operação" },
  { id: "atrasos", label: "Atrasos", group: "Operação" },
  { id: "avisos", label: "Avisos", group: "Comunicação" },
  { id: "decisoes", label: "Decisões", group: "Comunicação" },
  { id: "configuracoes", label: "Configurações", group: "Sistema" },
] as const;
type PageId = (typeof PAGES)[number]["id"];

const ICONS: Record<PageId, string> = {
  "visao-geral": "M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z",
  triagem: "M4 6h16M4 12h10M4 18h6M15 17l2 2 4-4",
  mapa: "M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14",
  atrasos: "M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9v4l2.5 2.5M9 2h6",
  avisos: "M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1zM16 8a5 5 0 0 1 0 8",
  decisoes: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5",
  configuracoes: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1",
};

const Icon = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

const LineBadge = ({ line }: { line: string }) => <span className={`g-badge ${line === "557" ? "l557" : ""}`}>{line || "—"}</span>;
const pct = (n: number) => `${Math.round(n * 100)}%`;
const START = 10 * 3600 + 20 * 60;
const END = 11 * 3600 + 30 * 60;

/** A evidência do detector traz horários em UTC (`13:59:04Z`); mostra no horário do Rio. */
const rioEvidence = (text: string) =>
  text.replace(/\b(\d{2}):(\d{2}):(\d{2})Z\b/g, (_, h: string, m: string, s: string) => `${String((Number(h) + 21) % 24).padStart(2, "0")}:${m}:${s}`);

/** Quando o evento aconteceu: horário simulado do replay ou hora real do cadastro. */
const whenLabel = (r: EventRecord) => `${rioTime(r.event.detectedAt)}${isReplay(r) ? "" : " · hora real"}`;

function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const [s, setS] = useState<Settings>(DEFAULTS);
  useEffect(() => {
    try {
      const raw = localStorage.getItem("koe-gestor");
      if (raw) setS({ ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) });
    } catch {
      /* configuração salva corrompida: segue com o padrão */
    }
  }, []);
  return [
    s,
    (patch) =>
      setS((prev) => {
        const next = { ...prev, ...patch };
        try {
          localStorage.setItem("koe-gestor", JSON.stringify(next));
        } catch {
          /* sem localStorage: vale só nesta aba */
        }
        return next;
      }),
  ];
}

function usePage(): PageId {
  const [page, setPage] = useState<PageId>("visao-geral");
  useEffect(() => {
    const read = () => {
      const h = location.hash.slice(1);
      setPage(PAGES.some((p) => p.id === h) ? (h as PageId) : "visao-geral");
      window.scrollTo(0, 0);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  return page;
}

/** Três pontos espalhados da linha, para as previsões de exemplo. */
function pickStops(stops: LineStop[], line: string): string[] {
  const all = stops.filter((s) => s.line === line);
  return [0.25, 0.5, 0.8].flatMap((f) => all[Math.floor(f * all.length)]?.name ?? []);
}

/* ---------- Previsões de chegada (simuladas até o modelo de ETA entrar) ---------- */
const DELAYS = [1, 6, 0, 11, 0, 2, 8, 0, 1, 14, 0, 2];
type Arrival = { line: string; stop: string; vehicle: string; sched: number; pred: number; delay: number };
function arrivals(t: number, lines: string[], stops: LineStop[]): Arrival[] {
  const rows: Arrival[] = [];
  for (const line of lines)
    pickStops(stops, line).forEach((stop, si) => {
      for (let i = 0; i < 12; i++) {
        const sched = START + i * 480 + si * 600;
        const delay = (DELAYS[(i * 5 + si * 7 + (line === "557" ? 3 : 0)) % DELAYS.length] ?? 0) * 60;
        const pred = sched + delay;
        if (pred >= t - 30 && pred <= t + 1800) rows.push({ line, stop, vehicle: (line === "483" ? "C475" : "D132") + String(i + 3).padStart(2, "0"), sched, pred, delay });
      }
    });
  return rows;
}

export function GestorApp({ shapes, stops }: { shapes: MapShape[]; stops: LineStop[] }) {
  const page = usePage();
  const [settings, set] = useSettings();
  const [records, setRecords] = useState<EventRecord[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [closures, setClosures] = useState<Closure[]>([]);
  const [replay, setReplay] = useState<ReplayWindow | null>(null);
  const [loadError, setLoadError] = useState("");
  const [t, setT] = useState(11 * 3600);
  const [playing, setPlaying] = useState(true);
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [dialog, setDialog] = useState(false);

  const load = useCallback(async () => {
    try {
      const [ev, al, cl] = await Promise.all([api.events(), api.alerts(), api.closures()]);
      setRecords(ev.events);
      setReplay(ev.replay);
      setAlerts(al.alerts);
      setClosures(cl.closures);
      setLoadError("");
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Falha ao carregar");
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 10000);
    return () => clearInterval(id);
  }, [load]);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setT((v) => Math.min(END, v + settings.speed)), 1000);
    return () => clearInterval(id);
  }, [playing, settings.speed]);
  useEffect(() => {
    if (t >= END) setPlaying(false);
  }, [t]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(""), 3600);
    return () => clearTimeout(id);
  }, [toast]);

  const operator = settings.operator.trim() || "operador";
  const fail = (e: unknown) =>
    setToast(e instanceof ApiError && e.status === 401 ? "O servidor pediu o token do gestor. Coloque em Configurações." : e instanceof Error ? e.message : "Algo deu errado");

  const pending = useMemo(
    () => records.filter((r) => !r.decision && r.event.confidence >= settings.minConf && (!r.event.line || settings.lines.includes(r.event.line) || !isReplay(r))).sort((a, b) => b.event.confidence - a.event.confidence),
    [records, settings.minConf, settings.lines],
  );
  const decided = useMemo(() => records.filter((r) => r.decision).sort((a, b) => (b.decision?.decidedAt ?? "").localeCompare(a.decision?.decidedAt ?? "")), [records]);
  const hidden = records.filter((r) => !r.decision).length - pending.length;
  const selected = pending.find((r) => r.event.id === sel) ?? pending[0];
  const arr = useMemo(() => arrivals(t, settings.lines, stops), [t, settings.lines, stops]);
  const late = arr.filter((a) => a.delay >= settings.minDelay * 60).sort((a, b) => b.delay - a.delay);
  const onTime = arr.length ? (arr.length - late.length) / arr.length : 1;

  async function detect() {
    setBusy("detect");
    try {
      const results = await Promise.all(settings.lines.map((line) => api.detect(line, demoIso(t), settings.token)));
      const found = results.flatMap((r) => r.events).filter((r) => !r.decision).length;
      await load();
      setToast(found ? `${found} evento(s) detectado(s) às ${fmtClock(t)} do replay e triados.` : `Nada novo às ${fmtClock(t)} do replay.`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }

  async function decide(r: EventRecord, input: Omit<DecisionInput, "operator">) {
    setBusy("decide");
    try {
      const { record } = await api.decide(r.event.id, { ...input, operator }, settings.token);
      await load();
      setSel(null);
      setToast(record.decision?.finalText ? (record.decision.closureId ? "Aviso publicado e trecho fora do roteamento." : "Aviso publicado para os passageiros.") : "Decisão registrada. Nada foi publicado.");
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }

  async function addEvent(kind: EventKind, line: string, description: string, stop?: LineStop) {
    setBusy("add");
    try {
      const { record } = await api.addEvent({ kind, line, description, ...(stop && { stopId: stop.id, location: stop.location }) }, settings.token);
      setDialog(false);
      await load();
      setSel(record.event.id);
      location.hash = "triagem";
      setToast("Evento registrado e triado. Está na fila.");
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }

  async function endClosure(id: string) {
    try {
      await api.endClosure(id, settings.token);
      await load();
      setToast("Interdição encerrada. O roteamento volta a usar o trecho.");
    } catch (e) {
      fail(e);
    }
  }

  const groups = [...new Set(PAGES.map((p) => p.group))];
  const count: Partial<Record<PageId, number>> = { triagem: pending.length, avisos: alerts.length };

  return (
    <div className="g-root" data-theme={settings.theme}>
      <header className="g-top">
        <a className="g-logo" href="#visao-geral">
          <KoeLogo height={30} />
          <small>
            Gestor Público
            <br />
            Prefeitura do Rio
          </small>
        </a>
        <div className="g-clock">
          <div>
            <div className="lbl">Horário da demo · replay de 21/11/2026</div>
            <div className="t">{fmtClock(t, true)}</div>
          </div>
          <span className="g-pill replay">REPLAY</span>
          <div className="g-prog" title="Janela do replay, de 10:20 a 11:30">
            <i style={{ width: `${((t - START) / (END - START)) * 100}%` }} />
          </div>
          <button className="g-cbtn" onClick={() => setPlaying(!playing)} aria-label={playing ? "Pausar o replay" : "Continuar o replay"}>
            {playing ? "❚❚" : "▶"}
          </button>
        </div>
        <div className="g-user">
          <a className="g-bell" href="#triagem" aria-label={`${pending.length} eventos aguardando decisão`}>
            <Icon d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0" />
            {pending.length > 0 && <b>{pending.length}</b>}
          </a>
          <span className="name">{operator}</span>
          <span className="g-av" aria-hidden="true">
            {operator[0]?.toUpperCase()}
          </span>
        </div>
      </header>

      <div className="g-shell">
        <nav className="g-side" aria-label="Seções">
          {groups.map((g) => (
            <div key={g} className="g-navgroup">
              <span className="grp">{g}</span>
              {PAGES.filter((p) => p.group === g).map((p) => (
                <a key={p.id} href={`#${p.id}`} aria-current={page === p.id ? "page" : undefined}>
                  <Icon d={ICONS[p.id]} />
                  {p.label}
                  {!!count[p.id] && <span className={`c ${p.id === "avisos" ? "b" : ""}`}>{count[p.id]}</span>}
                </a>
              ))}
            </div>
          ))}
          <div className="foot">
            Linhas monitoradas: {settings.lines.join(", ")}
            <br />
            GPS: SMTR, Prefeitura do Rio de Janeiro
          </div>
        </nav>

        <main className="g-page">
          {loadError && <p className="g-banner">Não consegui falar com a API: {loadError}. Tento de novo a cada 10 s.</p>}

          {page === "visao-geral" && (
            <>
              <PageHead title={`Olá, ${operator}`} sub="Resumo da operação no horário da demo." action={<a className="g-btn pri" href="#triagem">Ir para a triagem</a>} />
              <div className="g-kpis">
                <a className="g-kpi hot" href="#triagem"><b>{pending.length}</b><span>aguardando sua decisão</span></a>
                <a className="g-kpi" href="#avisos"><b>{alerts.length}</b><span>avisos publicados</span></a>
                <a className="g-kpi" href="#mapa"><b>{closures.length}</b><span>interdições no roteamento</span></a>
                <a className="g-kpi" href="#atrasos"><b>{pct(onTime)}</b><span>chegadas no horário (30 min, simulado)</span></a>
              </div>
              <div className="g-2">
                <Card title="Próximas decisões" link={["#triagem", "ver fila completa"]}>
                  <Queue items={pending.slice(0, 3)} link />
                </Card>
                <Card title="Mapa de ocorrências" link={["#mapa", "abrir mapa"]}>
                  <GestorMap shapes={shapes} records={records} closures={closures} height={280} />
                </Card>
              </div>
              <div className="g-2">
                <Card title="Últimas decisões" link={["#decisoes", "histórico"]}>
                  <DecisionTable items={decided.slice(0, 4)} compact />
                </Card>
                <Card title="Piores atrasos agora" link={["#atrasos", "ver atrasos"]} tag="Simulado">
                  <ArrivalTable items={late.slice(0, 4)} t={t} compact />
                </Card>
              </div>
            </>
          )}

          {page === "triagem" && (
            <>
              <PageHead
                crumb="Operação"
                title="Triagem"
                sub="A IA sugere, você decide. Cada decisão vai para o decisoes.csv."
                action={
                  <div className="g-acts">
                    <button className="g-btn sec" onClick={() => setDialog(true)}>+ Registrar evento</button>
                    <button className="g-btn pri" onClick={() => void detect()} disabled={busy === "detect"}>
                      {busy === "detect" ? "Detectando e triando…" : `Rodar detector às ${fmtClock(t)}`}
                    </button>
                  </div>
                }
              />
              <div className="g-tri">
                <Card title="Fila" tag={`${pending.length} aguardando${hidden > 0 ? ` · ${hidden} abaixo do filtro` : ""}`}>
                  <Queue items={pending} selected={selected?.event.id} onPick={setSel} />
                </Card>
                {selected ? (
                  <Decision key={selected.event.id} r={selected} operator={operator} busy={busy === "decide"} onDecide={(input) => void decide(selected, input)} />
                ) : (
                  <div className="g-card g-empty big">
                    <h2>Tudo decidido</h2>
                    Rode o detector no horário da demo ou registre um evento.
                  </div>
                )}
              </div>
            </>
          )}

          {page === "mapa" && (
            <>
              <PageHead crumb="Operação" title="Mapa de ocorrências" sub="Traçados das linhas do replay, eventos e interdições ativas." />
              <div className="g-2">
                <div className="g-card">
                  <GestorMap shapes={shapes} records={records} closures={closures} height={520} />
                  <div className="g-legend">
                    <span><i style={{ background: "#ff6f59" }} />aguardando decisão</span>
                    <span><i style={{ background: "#3e3efa" }} />aviso publicado</span>
                    <span><i style={{ background: "#94a3b8" }} />sem aviso</span>
                    <span><i className="ring" />interdição</span>
                  </div>
                </div>
                <Card title="Interdições ativas">
                  {closures.length ? (
                    closures.map((c) => (
                      <div className="g-alrow" key={c.id}>
                        <div style={{ flex: 1 }}>
                          <b>{c.kind === "operator" ? "Aprovada pelo gestor" : "Prevista"}</b>
                          {c.zone && <> · raio {c.zone.radiusMeters} m</>}
                          <br />
                          {c.reason}
                          <br />
                          <span className="g-mute">{c.approvedBy ? `por ${c.approvedBy} · ` : ""}{rioTime(c.createdAt)} (hora real)</span>
                        </div>
                        <button className="g-btn ghost sm" onClick={() => void endClosure(c.id)}>Encerrar</button>
                      </div>
                    ))
                  ) : (
                    <div className="g-empty">Nenhuma interdição ativa. Crie uma ao aprovar um evento na Triagem.</div>
                  )}
                </Card>
              </div>
            </>
          )}

          {page === "atrasos" && (
            <>
              <PageHead crumb="Operação" title="Onde está atrasando agora" sub={`Próximos 30 min do horário da demo. Só aparece atraso de ${settings.minDelay} min ou mais.`} />
              <p className="g-sim"><strong>Simulado</strong>Os pontos são da linha, mas horários e atrasos são de exemplo até o modelo de previsão de chegada entrar.</p>
              <div className="g-lines">
                {settings.lines.map((l) => {
                  const rs = arr.filter((a) => a.line === l);
                  const ls = late.filter((a) => a.line === l);
                  const p = rs.length ? (rs.length - ls.length) / rs.length : 1;
                  return (
                    <div className="g-card" key={l}>
                      <div className="g-head"><LineBadge line={l} /><span className="g-mute">{rs.length} chegadas em 30 min</span></div>
                      <b className="g-big">{pct(p)}</b> <span className="g-mute">no horário</span>
                      <div className="g-meter"><i style={{ width: pct(p) }} /></div>
                      <span className="g-mute">{ls[0] ? `Pior atraso: +${Math.round(ls[0].delay / 60)} min em ${ls[0].stop}` : "Sem atrasos relevantes"}</span>
                    </div>
                  );
                })}
              </div>
              <Card title="Chegadas atrasadas" tag={`${late.length} acima de ${settings.minDelay} min`}>
                <ArrivalTable items={late} t={t} />
              </Card>
            </>
          )}

          {page === "avisos" && (
            <>
              <PageHead crumb="Comunicação" title="Avisos publicados" sub="O que o passageiro vê agora no app e no WhatsApp." />
              <div className="g-2">
                <Card title="Publicados">
                  {alerts.length ? (
                    alerts.map((a) => (
                      <div className="g-alrow" key={a.eventId}>
                        <LineBadge line={a.line} />
                        <div style={{ flex: 1 }}>
                          <b>{KIND[a.kind]}</b>
                          <br />
                          {a.text}
                          <br />
                          <span className="g-mute">
                            Publicado às {rioTime(a.publishedAt)} (hora real){a.replayAt ? ` · evento das ${rioTime(a.replayAt)} do replay` : ""}
                          </span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="g-empty">Nenhum aviso publicado. Aprove um evento na <a href="#triagem">Triagem</a>.</div>
                  )}
                </Card>
                <Card title="Como o passageiro vê" tag="app koé">
                  <div className="g-phone">
                    <header>Agora na cidade</header>
                    {alerts.length ? (
                      alerts.slice(0, 4).map((a) => (
                        <div className="al" key={a.eventId}>
                          <span className="k"><span className="dot" />{KIND[a.kind].toUpperCase()}{a.line ? ` · LINHA ${a.line}` : ""}</span>
                          {a.text}
                          <span className="by">Publicado às {rioTime(a.publishedAt)} pela Prefeitura</span>
                        </div>
                      ))
                    ) : (
                      <p className="none">Nenhum aviso agora. Quando você aprovar um, ele aparece aqui.</p>
                    )}
                  </div>
                </Card>
              </div>
            </>
          )}

          {page === "decisoes" && (
            <>
              <PageHead
                crumb="Comunicação"
                title="Decisões"
                sub="Histórico que vira o decisoes.csv da Trilha 1."
                action={
                  <div className="g-acts">
                    <a className="g-btn sec" href="/api/events/eventos.csv">Baixar eventos.csv</a>
                    <a className="g-btn pri" href="/api/events/decisoes.csv">Baixar decisoes.csv</a>
                  </div>
                }
              />
              <div className="g-agree">
                {(["aceitou", "ajustou", "rejeitou"] as const).map((v) => {
                  const n = decided.filter((r) => r.decision?.verdict === v).length;
                  return (
                    <div className="g-card" key={v}>
                      <b className="g-big">{n}</b> <span className="g-mute">{decided.length ? pct(n / decided.length) : "0%"}</span>
                      <br />
                      <span className={`g-pill ${VERDICT[v][0]}`}>{VERDICT[v][2]}</span>
                    </div>
                  );
                })}
              </div>
              <div className="g-card">
                <DecisionTable items={decided} />
              </div>
            </>
          )}

          {page === "configuracoes" && <SettingsPage s={settings} set={set} reset={() => { setT(11 * 3600); setPlaying(true); }} replay={replay} />}
        </main>
      </div>

      {dialog && <NewEvent busy={busy === "add"} lines={replay?.lines ?? settings.lines} stops={stops} onClose={() => setDialog(false)} onSubmit={(k, l, d, st) => void addEvent(k, l, d, st)} />}
      {toast && <div className="g-toast" role="status">{toast}</div>}
    </div>
  );
}

const VERDICT = { aceitou: ["ok", "Aceitou", "Aceitou a sugestão"], ajustou: ["warn", "Ajustou", "Ajustou o texto"], rejeitou: ["bad", "Rejeitou", "Rejeitou"] } as const;

function PageHead({ crumb, title, sub, action }: { crumb?: string; title: string; sub: string; action?: ReactNode }) {
  return (
    <div className="g-ph">
      <div>
        {crumb && <span className="g-crumb">{crumb}</span>}
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      {action}
    </div>
  );
}

function Card({ title, link, tag, children }: { title: string; link?: [string, string]; tag?: string; children: ReactNode }) {
  return (
    <section className="g-card">
      <div className="g-head">
        <h2>{title}</h2>
        {link ? <a href={link[0]} className="g-mute">{link[1]}</a> : tag ? <span className="g-mute">{tag}</span> : null}
      </div>
      {link && tag && <p className="g-sim small"><strong>{tag}</strong>previsões de exemplo</p>}
      {children}
    </section>
  );
}

function Queue({ items, selected, onPick, link }: { items: EventRecord[]; selected?: string; onPick?: (id: string) => void; link?: boolean }) {
  if (!items.length) return <div className="g-empty">Nada aguardando decisão.</div>;
  return (
    <div className="g-queue">
      {items.map((r) => {
        const body = (
          <>
            <span className="r"><LineBadge line={r.event.line} /><span className="kind">{KIND[r.event.kind]}</span><span className="g-mute" style={{ marginLeft: "auto" }}>{whenLabel(r)}</span></span>
            <span className="d">{r.event.description}</span>
            <span className="r">
              <span className="g-conf"><i style={{ width: pct(r.event.confidence) }} /></span>
              <span className="g-mute">{pct(r.event.confidence)}</span>
              <span className={`g-pill ${r.triage.recommendation === "avisar" ? "rec-y" : "rec-n"}`}>{r.triage.recommendation === "avisar" ? "avisar" : "não avisar"}</span>
            </span>
          </>
        );
        return link ? (
          <a key={r.event.id} className="g-qi" href="#triagem">{body}</a>
        ) : (
          <button key={r.event.id} className="g-qi" aria-current={selected === r.event.id} onClick={() => onPick?.(r.event.id)}>{body}</button>
        );
      })}
    </div>
  );
}

const MODES: [SegmentMode, string][] = [["bus", "Ônibus"], ["metro", "Metrô"], ["vlt", "VLT"], ["walk", "A pé"]];

function Decision({ r, operator, busy, onDecide }: { r: EventRecord; operator: string; busy: boolean; onDecide: (input: Omit<DecisionInput, "operator">) => void }) {
  const { event: e, triage } = r;
  const avisar = triage.recommendation === "avisar";
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(triage.suggestedText || e.description);
  const [closure, setClosure] = useState(e.kind === "interdicao" && !!e.location);
  const [radius, setRadius] = useState(300);
  const [modes, setModes] = useState<SegmentMode[]>(["bus"]);
  const rule = isRule(r);
  const who = rule ? "Regra" : "IA";
  const clos = closure ? { radiusMeters: radius, modes } : undefined;

  return (
    <section className="g-card g-detail" aria-live="polite">
      <div className="g-dtitle">
        <LineBadge line={e.line} />
        <h2>{KIND[e.kind]}</h2>
        <span className="g-mute">{e.id} · {isReplay(r) ? `detectado às ${rioTime(e.detectedAt)} do replay` : `registrado às ${rioTime(e.detectedAt)} (hora real)`}</span>
      </div>
      <p className="lead">{e.description}</p>
      <div className="g-boxes">
        <div className="g-box"><h4>Evidência</h4>{rioEvidence(e.evidence)}</div>
        <div className="g-box"><h4>Detector</h4>{e.detector}{e.vehicleId && <><br /><span className="g-mute">veículo {e.vehicleId}</span></>}</div>
        <div className="g-box"><h4>Confiança do detector</h4><b className="g-big">{pct(e.confidence)}</b></div>
      </div>
      <div className={`g-ai ${rule ? "rule" : ""}`}>
        <div className="who">
          {rule ? <span className="g-pill rec-n">Regra automática</span> : <span className="g-pill brand">Triagem por IA</span>}
          <span>{triage.model}</span>
          <span className={`g-pill ${avisar ? "rec-y" : "rec-n"}`}>{who}: {avisar ? "avisar" : "não avisar"}</span>
          <span className="g-mute">confiança {pct(triage.confidence)}</span>
        </div>
        <div><h4>Por quê</h4>{triage.justification}</div>
        {editing ? (
          <>
            <label htmlFor="g-edtext"><h4>Texto para o passageiro</h4></label>
            <textarea id="g-edtext" maxLength={240} value={text} onChange={(ev) => setText(ev.target.value)} autoFocus />
            <div className="g-count">{text.length}/240</div>
          </>
        ) : triage.suggestedText ? (
          <div><h4>Aviso sugerido para o passageiro</h4><div className="g-sugg">{triage.suggestedText}</div></div>
        ) : (
          <div className="g-box">Sem aviso sugerido. Se quiser avisar mesmo assim, escreva o aviso.</div>
        )}
      </div>
      <div className="g-clos">
        <label>
          <input type="checkbox" checked={closure} disabled={!e.location} onChange={(ev) => setClosure(ev.target.checked)} />
          Também tirar o trecho do roteamento (interdição)
        </label>
        {!e.location ? (
          <span className="g-mute">Este evento não tem local, então não dá para interditar.</span>
        ) : closure ? (
          <>
            <div className="g-range">
              <input type="range" min={100} max={2000} step={100} value={radius} onChange={(ev) => setRadius(Number(ev.target.value))} aria-label="Raio da interdição" />
              <b>{radius} m</b>
            </div>
            <div className="g-chips">
              {MODES.map(([k, l]) => (
                <button key={k} className="g-chip" aria-pressed={modes.includes(k)} onClick={() => setModes(modes.includes(k) ? (modes.length > 1 ? modes.filter((m) => m !== k) : modes) : [...modes, k])}>{l}</button>
              ))}
            </div>
          </>
        ) : (
          <span className="g-mute">O motor de rotas passa a desviar desse ponto assim que você publicar.</span>
        )}
      </div>
      <div className="g-acts">
        {editing ? (
          <>
            <button className="g-btn pri" disabled={busy || !text.trim()} onClick={() => onDecide({ verdict: "ajustou", text: text.trim(), closure: clos })}>Publicar aviso ajustado</button>
            <button className="g-btn sec" onClick={() => setEditing(false)}>Cancelar edição</button>
          </>
        ) : avisar ? (
          <>
            <button className="g-btn pri" disabled={busy} onClick={() => onDecide({ verdict: "aceitou", closure: clos })}>Aprovar e publicar</button>
            <button className="g-btn sec" onClick={() => setEditing(true)}>Editar aviso</button>
            <button className="g-btn ghost" disabled={busy || closure} title={closure ? "Interdição precisa de aviso publicado" : undefined} onClick={() => onDecide({ verdict: "rejeitou" })}>Rejeitar</button>
          </>
        ) : (
          <>
            <button className="g-btn pri" disabled={busy || closure} onClick={() => onDecide({ verdict: "aceitou" })}>Concordar: não avisar</button>
            <button className="g-btn sec" onClick={() => setEditing(true)}>Escrever um aviso</button>
          </>
        )}
      </div>
      <p className="g-mute" style={{ margin: 0 }}>Sua decisão vai para o decisoes.csv como <b>{operator}</b>.</p>
    </section>
  );
}

function DecisionTable({ items, compact }: { items: EventRecord[]; compact?: boolean }) {
  if (!items.length) return <div className="g-empty">Nenhuma decisão ainda.</div>;
  return (
    <div className="g-scroll">
      <table className="g-table">
        {!compact && (
          <thead>
            <tr><th>Decidido</th><th>Evento</th><th>Recomendação</th><th>Decisão</th><th>Operador</th><th>Texto final</th></tr>
          </thead>
        )}
        <tbody>
          {items.map((r) => {
            const d = r.decision!;
            const v = VERDICT[d.verdict];
            return (
              <tr key={r.event.id}>
                <td className="n">{rioTime(d.decidedAt)}</td>
                <td><LineBadge line={r.event.line} /> {KIND[r.event.kind]}</td>
                {!compact && <td>{isRule(r) ? "Regra" : "IA"}: {r.triage.recommendation === "avisar" ? "avisar" : "não avisar"}</td>}
                <td><span className={`g-pill ${v[0]}`}>{v[1]}</span></td>
                <td className="g-mute">{d.operator}</td>
                {!compact && <td className="wrap">{d.finalText || <span className="g-mute">nada publicado</span>}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ArrivalTable({ items, t, compact }: { items: Arrival[]; t: number; compact?: boolean }) {
  if (!items.length) return <div className="g-empty">Nenhum atraso relevante agora.</div>;
  return (
    <div className="g-scroll">
      <table className="g-table">
        {!compact && (
          <thead>
            <tr><th>Linha</th><th>Parada</th><th>Veículo</th><th className="n">Previsto</th><th className="n">Programado</th><th>Atraso</th></tr>
          </thead>
        )}
        <tbody>
          {items.map((a) => {
            const m = Math.round(a.delay / 60);
            const em = Math.max(0, Math.round((a.pred - t) / 60));
            return (
              <tr key={`${a.line}-${a.stop}-${a.vehicle}`}>
                <td><LineBadge line={a.line} /></td>
                <td className="wrap">{a.stop}{compact && <><br /><span className="g-mute">{a.vehicle}</span></>}</td>
                {!compact && <td>{a.vehicle}</td>}
                <td className="n"><b>{fmtClock(a.pred)}</b> <span className="g-mute">{em ? `em ${em} min` : "chegando"}</span></td>
                {!compact && <td className="n g-mute">{fmtClock(a.sched)}</td>}
                <td><span className={`g-pill ${m <= 7 ? "warn" : "bad"}`}>+{m} min</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function NewEvent({ busy, lines, stops, onClose, onSubmit }: { busy: boolean; lines: string[]; stops: LineStop[]; onClose: () => void; onSubmit: (k: EventKind, l: string, d: string, stop?: LineStop) => void }) {
  const [kind, setKind] = useState<EventKind>("interdicao");
  const [line, setLine] = useState(lines[0] ?? "483");
  const [stopId, setStopId] = useState("");
  const [desc, setDesc] = useState("");
  const lineStops = stops.filter((s) => s.line === line);
  useEffect(() => {
    const esc = (ev: KeyboardEvent) => ev.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="g-modal" role="dialog" aria-modal="true" aria-labelledby="g-dh" onClick={(ev) => ev.target === ev.currentTarget && onClose()}>
      <form
        className="g-dialog"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (desc.trim()) onSubmit(kind, line, desc.trim(), lineStops.find((s) => s.id === stopId));
        }}
      >
        <h2 id="g-dh">Registrar evento</h2>
        <p className="g-mute">Entra na fila já triado, com a hora real do cadastro.</p>
        <div className="g-f">
          <label htmlFor="g-fk">Tipo</label>
          <select id="g-fk" value={kind} onChange={(ev) => setKind(ev.target.value as EventKind)}>
            {(Object.keys(KIND) as EventKind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}
          </select>
        </div>
        <div className="g-f">
          <label htmlFor="g-fl">Linha</label>
          <select id="g-fl" value={line} onChange={(ev) => { setLine(ev.target.value); setStopId(""); }}>
            {lines.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <div className="g-f">
          <label htmlFor="g-fs">Perto de qual ponto</label>
          <select id="g-fs" value={stopId} onChange={(ev) => setStopId(ev.target.value)}>
            <option value="">Sem local (não dá para interditar)</option>
            {lineStops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="g-f">
          <label htmlFor="g-fd">O que está acontecendo</label>
          <textarea id="g-fd" maxLength={300} required value={desc} onChange={(ev) => setDesc(ev.target.value)} placeholder="Ex.: obra fecha uma faixa da Rua Uranos nos dois sentidos" />
        </div>
        <div className="g-acts end">
          <button type="button" className="g-btn ghost" onClick={onClose}>Cancelar</button>
          <button className="g-btn pri" disabled={busy || !desc.trim()}>{busy ? "Triando…" : "Enviar para triagem"}</button>
        </div>
      </form>
    </div>
  );
}

function SettingsPage({ s, set, reset, replay }: { s: Settings; set: (p: Partial<Settings>) => void; reset: () => void; replay: ReplayWindow | null }) {
  const lines = replay?.lines ?? ["483", "557"];
  return (
    <>
      <PageHead crumb="Sistema" title="Configurações" sub="Ficam salvas neste navegador." />
      <section className="g-card g-set">
        <h2>Aparência</h2>
        <div className="g-srow">
          <div><b>Tema</b><p>O escuro ajuda em sala de operação com pouca luz.</p></div>
          <div className="g-chips" role="group" aria-label="Tema">
            {(["claro", "escuro", "sistema"] as const).map((th) => (
              <button key={th} className="g-chip" aria-pressed={s.theme === th} onClick={() => set({ theme: th })}>{th === "claro" ? "Claro" : th === "escuro" ? "Escuro" : "Igual ao sistema"}</button>
            ))}
          </div>
        </div>
      </section>
      <section className="g-card g-set">
        <h2>Operador</h2>
        <div className="g-srow">
          <div><label htmlFor="g-op"><b>Nome do operador</b></label><p>Vai na coluna operador do decisoes.csv.</p></div>
          <input id="g-op" type="text" maxLength={60} value={s.operator} placeholder="Ex.: ana.souza" onChange={(ev) => set({ operator: ev.target.value })} />
        </div>
        <div className="g-srow">
          <div><label htmlFor="g-tk"><b>Token do gestor</b></label><p>No site publicado, aprovar, detectar e interditar pedem o GESTOR_TOKEN.</p></div>
          <input id="g-tk" type="password" autoComplete="off" value={s.token} onChange={(ev) => set({ token: ev.target.value.trim() })} />
        </div>
      </section>
      <section className="g-card g-set">
        <h2>Triagem</h2>
        <div className="g-srow">
          <div><label htmlFor="g-mc"><b>Confiança mínima para entrar na fila</b></label><p>Eventos abaixo disso ficam fora da fila, mas continuam salvos.</p></div>
          <div className="g-range"><input id="g-mc" type="range" min={0} max={90} step={5} value={Math.round(s.minConf * 100)} onChange={(ev) => set({ minConf: Number(ev.target.value) / 100 })} /><b>{pct(s.minConf)}</b></div>
        </div>
        <div className="g-srow">
          <div><b>Linhas monitoradas</b><p>O detector roda nestas linhas do replay.</p></div>
          <div className="g-chips">
            {lines.map((l) => (
              <button key={l} className="g-chip" aria-pressed={s.lines.includes(l)} onClick={() => set({ lines: s.lines.includes(l) ? (s.lines.length > 1 ? s.lines.filter((x) => x !== l) : s.lines) : [...s.lines, l].sort() })}>{l}</button>
            ))}
          </div>
        </div>
        <div className="g-srow">
          <div><b>Publicação automática</b><p>Desligada de propósito: todo aviso passa por uma pessoa.</p></div>
          <label className="g-sw"><input type="checkbox" disabled />Publicar sem revisão</label>
        </div>
      </section>
      <section className="g-card g-set">
        <h2>Atrasos</h2>
        <div className="g-srow">
          <div><label htmlFor="g-md"><b>Atraso mínimo para destacar</b></label><p>Chegadas abaixo disso contam como no horário.</p></div>
          <select id="g-md" value={s.minDelay} onChange={(ev) => set({ minDelay: Number(ev.target.value) })}>
            {[2, 3, 5, 10].map((m) => <option key={m} value={m}>{m} min</option>)}
          </select>
        </div>
      </section>
      <section className="g-card g-set">
        <h2>Replay</h2>
        <div className="g-srow">
          <div><b>Velocidade do horário da demo</b><p>GPS gravado de 21/11/2026, das 10:20 às 11:30. Não é ao vivo.</p></div>
          <div className="g-chips">
            {[1, 10, 60].map((sp) => <button key={sp} className="g-chip" aria-pressed={s.speed === sp} onClick={() => set({ speed: sp })}>{sp}×</button>)}
          </div>
        </div>
        <div className="g-srow">
          <div><b>Voltar o relógio</b><p>Leva o horário da demo para 11:00, sem apagar decisões.</p></div>
          <button className="g-btn sec" onClick={reset}>Reiniciar relógio</button>
        </div>
      </section>
    </>
  );
}

