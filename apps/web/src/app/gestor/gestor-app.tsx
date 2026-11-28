"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Closure, EventKind, EventRecord, SegmentMode } from "@/domain/types";
import { KoeLogo } from "../koe/logo";
import {
  ApiError,
  createClosure,
  createEvent,
  decideEvent,
  detectEvents,
  endClosure,
  listAlerts,
  listClosures,
  listEvents,
  type DetectResult,
  type PublishedAlert,
  type ReplayWindow,
} from "./api";
import {
  adjustPrefill,
  buildClosureBody,
  buildDecisionBody,
  buildManualEventBody,
  CLOSURE_KIND_LABEL,
  DEFAULT_RADIUS_METERS,
  EVENT_KINDS,
  evidenceToRio,
  formatRio,
  formatRioClock,
  initialDecisionDraft,
  isReplayEvent,
  KIND_LABEL,
  MAX_RADIUS_METERS,
  MODE_LABEL,
  percent,
  previewFinalText,
  replaySteps,
  RIO_PRESETS,
  SEGMENT_MODES,
  triageSource,
  VERDICT_LABEL,
  MANUAL_DETECTOR,
  type ClosureDraft,
  type DecisionDraft,
  type ManualEventDraft,
  type StandaloneClosureDraft,
} from "./format";

const TOKEN_KEY = "koe-gestor-token";
const OPERATOR_KEY = "koe-gestor-operator";
const THEME_KEY = "koe-gestor-theme";
const DEFAULT_OPERATOR = "Operador";
const POLL_MS = 15_000;
const SOURCE = "SMTR, Prefeitura do Rio de Janeiro";

type Outcome<T> = { ok: true; value: T } | { ok: false; error: string };
/** Roda uma escrita com o token salvo; 401 acende o aviso do token no topo. */
type Perform = <T>(fn: (token: string) => Promise<T>) => Promise<Outcome<T>>;

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStorage(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* navegador sem storage: o valor vale só nesta aba */
  }
}

function initialDark(): boolean {
  const own = readStorage(THEME_KEY);
  if (own) return own === "dark";
  try {
    const koe = JSON.parse(readStorage("koe-settings") ?? "null") as { on?: { dark?: boolean } } | null;
    return Boolean(koe?.on?.dark);
  } catch {
    return false;
  }
}

export function GestorApp() {
  const [token, setToken] = useState("");
  const [operator, setOperator] = useState(DEFAULT_OPERATOR);
  const [dark, setDark] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const tokenInput = useRef<HTMLInputElement>(null);

  const [events, setEvents] = useState<EventRecord[] | null>(null);
  const [replay, setReplay] = useState<ReplayWindow | null>(null);
  const [closures, setClosures] = useState<Closure[] | null>(null);
  const [alerts, setAlerts] = useState<PublishedAlert[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    setToken(readStorage(TOKEN_KEY) ?? "");
    setOperator(readStorage(OPERATOR_KEY) || DEFAULT_OPERATOR);
    setDark(initialDark());
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);

  const refresh = useCallback(async () => {
    const [ev, cl, al] = await Promise.allSettled([listEvents(), listClosures(), listAlerts()]);
    if (ev.status === "fulfilled") {
      setEvents(ev.value.events);
      setReplay(ev.value.replay);
    }
    if (cl.status === "fulfilled") setClosures(cl.value.closures);
    if (al.status === "fulfilled") setAlerts(al.value.alerts);
    const failed = [ev, cl, al].find((r) => r.status === "rejected");
    setLoadError(failed ? `Falha ao atualizar: ${failed.reason instanceof Error ? failed.reason.message : String(failed.reason)}` : null);
  }, []);

  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [refresh]);

  const perform: Perform = useCallback(
    async (fn) => {
      try {
        const value = await fn(token.trim());
        setAuthError(null);
        return { ok: true, value };
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          setAuthError(error.message);
          tokenInput.current?.focus();
          return { ok: false, error: "Token recusado (401). Veja o aviso no topo." };
        }
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    [token],
  );

  const hasReplay = (events ?? []).some((r) => isReplayEvent(r.event)) || (alerts ?? []).some((a) => a.replayAt);

  return (
    <div className="g-shell">
      <header className="g-header">
        <div className="g-header-row">
          <div className="g-brand">
            <KoeLogo height={34} />
            <div>
              <h1>Gestor Público</h1>
              <p>Monitor Inteligente da Mobilidade</p>
            </div>
          </div>
          <nav className="g-header-actions" aria-label="Navegação">
            <button type="button" className="g-ghost" onClick={() => { setDark(!dark); writeStorage(THEME_KEY, dark ? "light" : "dark"); }}>
              {dark ? "Tema claro" : "Tema escuro"}
            </button>
            <Link className="g-ghost" href="/">← Modo Passageiro</Link>
          </nav>
        </div>
        <div className="g-header-meta">
          <span className="g-source">Dados: <strong>{SOURCE}</strong></span>
          {hasReplay && (
            <span className="g-replay-pill" role="status">
              <strong>Replay</strong> Horário simulado: GPS gravado de sáb., 21/11/2026. Horas reais vêm marcadas como “hora real”.
            </span>
          )}
        </div>
      </header>

      <section className="g-auth" aria-label="Operador">
        <label className="g-field">
          <span>Token do gestor (GESTOR_TOKEN)</span>
          <input
            ref={tokenInput}
            type="password"
            autoComplete="off"
            placeholder="Cole o token para aprovar e cadastrar"
            value={token}
            onChange={(e) => { setToken(e.target.value); writeStorage(TOKEN_KEY, e.target.value.trim()); }}
          />
        </label>
        <label className="g-field narrow">
          <span>Operador</span>
          <input
            value={operator}
            maxLength={60}
            onChange={(e) => { setOperator(e.target.value); writeStorage(OPERATOR_KEY, e.target.value.trim()); }}
          />
        </label>
        <p className="g-auth-note">
          Salvo só neste navegador. Leitura é aberta; cadastrar, decidir e interditar exigem o token.
        </p>
        {authError && (
          <p className="g-banner bad" role="alert">
            <strong>Acesso negado (401).</strong> {authError}. Cole o <code>GESTOR_TOKEN</code> configurado no servidor no campo acima e tente de novo.
          </p>
        )}
      </section>

      {loadError && <p className="g-banner bad g-wide" role="alert">{loadError}</p>}

      <main className="g-grid">
        <div className="g-col">
          <DetectPanel replay={replay} perform={perform} onDone={refresh} />
          <ManualEventPanel perform={perform} onDone={refresh} />
          <EventQueue events={events} operator={operator} perform={perform} onDone={refresh} />
        </div>
        <div className="g-col">
          <ClosuresPanel closures={closures} operator={operator} perform={perform} onDone={refresh} />
          <AlertsPanel alerts={alerts} />
          <ExportPanel events={events} />
        </div>
      </main>

      <footer className="g-footer">
        Fonte dos dados: {SOURCE}. Detecção sobre GPS gravado (replay); triagem por IA com fallback por regra; toda publicação passa por um humano.
      </footer>
    </div>
  );
}

function Panel({ title, kicker, children, actions }: { title: string; kicker?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="g-panel">
      <div className="g-panel-head">
        <div>
          {kicker && <p className="g-kicker">{kicker}</p>}
          <h2>{title}</h2>
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

function FormError({ error }: { error: string | null }) {
  return error ? <p className="g-error" role="alert">{error}</p> : null;
}

/* ---------- Detecção no replay ---------- */

const DETECT_EXPECTED_S = 20;

function DetectPanel({ replay, perform, onDone }: { replay: ReplayWindow | null; perform: Perform; onDone: () => Promise<void> }) {
  const steps = useMemo(() => (replay ? replaySteps(replay.from, replay.to) : []), [replay]);
  const [line, setLine] = useState("483");
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DetectResult | null>(null);

  useEffect(() => {
    if (replay && !at) setAt(steps.includes(replay.defaultAt) ? replay.defaultAt : (steps[0] ?? replay.defaultAt));
  }, [replay, steps, at]);

  useEffect(() => {
    if (!busy) return;
    setElapsed(0);
    const started = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 250);
    return () => clearInterval(id);
  }, [busy]);

  const lines = replay?.lines.length ? replay.lines : ["483", "557"];

  async function run() {
    setBusy(true);
    setError(null);
    const outcome = await perform((token) => detectEvents(token, line, at));
    setBusy(false);
    if (outcome.ok) {
      setResult(outcome.value);
      await onDone();
    } else setError(outcome.error);
  }

  return (
    <Panel kicker="Nível 2 · Replay" title="Rodar detecção no GPS gravado">
      <p className="g-help">
        O detector <code>regras-gps-v1</code> lê o GPS da SMTR até o instante escolhido e a IA tria cada candidato.
        Janela: {replay ? `${formatRioClock(replay.from)} a ${formatRioClock(replay.to)} de sáb., 21/11` : "carregando…"} (horário simulado).
      </p>
      <div className="g-row">
        <label className="g-field narrow">
          <span>Linha</span>
          <select value={line} onChange={(e) => setLine(e.target.value)} disabled={busy}>
            {lines.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label className="g-field narrow">
          <span>Instante simulado (BRT)</span>
          <select value={at} onChange={(e) => setAt(e.target.value)} disabled={busy || steps.length === 0}>
            {steps.map((s) => <option key={s} value={s}>{formatRioClock(s)}</option>)}
          </select>
        </label>
        <button type="button" className="g-primary" onClick={run} disabled={busy || !at}>
          {busy ? "Detectando…" : "Rodar detecção"}
        </button>
      </div>
      {busy && (
        <div className="g-progress" role="status" aria-live="polite">
          <span className="g-progress-label">
            Detectando no replay e triando com IA… {elapsed} s <span className="g-muted">(costuma levar 8 a 20 s)</span>
          </span>
          <span className="g-progress-track"><span style={{ width: `${Math.min(95, (elapsed / DETECT_EXPECTED_S) * 100)}%` }} /></span>
        </div>
      )}
      <FormError error={error} />
      {result && !busy && (
        <p className="g-banner sim" role="status">
          <strong>Replay</strong> Linha {line} às {formatRio(result.simulatedAt)} (horário simulado): {result.events.length === 0
            ? "nenhum candidato neste instante. Tente outro horário."
            : `${result.events.length} candidato(s) na fila abaixo.`} Fonte: {result.source || SOURCE}.
        </p>
      )}
    </Panel>
  );
}

/* ---------- Local e modos ---------- */

function LocationPicker({ lat, lng, onChange, disabled }: { lat: string; lng: string; onChange: (lat: string, lng: string) => void; disabled?: boolean }) {
  return (
    <div className="g-location">
      <div className="g-chips" role="group" aria-label="Atalhos de local">
        {RIO_PRESETS.map((p) => {
          const active = lat === String(p.location.lat) && lng === String(p.location.lng);
          return (
            <button key={p.id} type="button" className="g-chip" aria-pressed={active} disabled={disabled}
              onClick={() => onChange(String(p.location.lat), String(p.location.lng))}>
              {p.label}
            </button>
          );
        })}
      </div>
      <div className="g-row">
        <label className="g-field narrow"><span>Latitude</span>
          <input inputMode="decimal" value={lat} disabled={disabled} placeholder="-22.9139" onChange={(e) => onChange(e.target.value, lng)} />
        </label>
        <label className="g-field narrow"><span>Longitude</span>
          <input inputMode="decimal" value={lng} disabled={disabled} placeholder="-43.185" onChange={(e) => onChange(lat, e.target.value)} />
        </label>
      </div>
    </div>
  );
}

function ModesPicker({ modes, onChange }: { modes: SegmentMode[]; onChange: (modes: SegmentMode[]) => void }) {
  return (
    <fieldset className="g-modes">
      <legend>Modos bloqueados</legend>
      {SEGMENT_MODES.map((m) => (
        <label key={m} className="g-check">
          <input type="checkbox" checked={modes.includes(m)}
            onChange={(e) => onChange(e.target.checked ? [...modes, m] : modes.filter((x) => x !== m))} />
          {MODE_LABEL[m]}
        </label>
      ))}
    </fieldset>
  );
}

function ClosureFields({ draft, onChange }: { draft: ClosureDraft; onChange: (draft: ClosureDraft) => void }) {
  return (
    <div className="g-closure-fields">
      <LocationPicker lat={draft.lat} lng={draft.lng} onChange={(lat, lng) => onChange({ ...draft, lat, lng })} />
      <div className="g-row">
        <label className="g-field narrow"><span>Raio (m, até {MAX_RADIUS_METERS})</span>
          <input type="number" min={1} max={MAX_RADIUS_METERS} step={50} value={draft.radiusMeters}
            onChange={(e) => onChange({ ...draft, radiusMeters: e.target.value })} />
        </label>
        <label className="g-field narrow"><span>Termina em (hora real, opcional)</span>
          <input type="datetime-local" value={draft.endsAt} onChange={(e) => onChange({ ...draft, endsAt: e.target.value })} />
        </label>
      </div>
      <ModesPicker modes={draft.modes} onChange={(modes) => onChange({ ...draft, modes })} />
    </div>
  );
}

/* ---------- Cadastro manual ---------- */

const EMPTY_EVENT: ManualEventDraft = { kind: "interdicao", line: "483", description: "", evidence: "", vehicleId: "", stopId: "", lat: "", lng: "" };

function ManualEventPanel({ perform, onDone }: { perform: Perform; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ManualEventDraft>(EMPTY_EVENT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const set = (patch: Partial<ManualEventDraft>) => setDraft((d) => ({ ...d, ...patch }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const built = buildManualEventBody(draft);
    if (!built.ok) return setError(built.error);
    setBusy(true);
    setError(null);
    setSaved(null);
    const outcome = await perform((token) => createEvent(token, built.body));
    setBusy(false);
    if (!outcome.ok) return setError(outcome.error);
    setSaved(`Evento ${outcome.value.record.event.id} cadastrado e triado. Decida na fila abaixo.`);
    setDraft(EMPTY_EVENT);
    await onDone();
  }

  return (
    <Panel kicker="Nível 2 · Operador" title="Cadastrar evento manual"
      actions={<button type="button" className="g-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Fechar" : "Novo evento"}</button>}>
      {saved && <p className="g-banner ok" role="status">{saved}</p>}
      {open && (
        <form className="g-form" onSubmit={submit}>
          <div className="g-row">
            <label className="g-field"><span>Tipo</span>
              <select value={draft.kind} onChange={(e) => set({ kind: e.target.value as EventKind })}>
                {EVENT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
            </label>
            <label className="g-field narrow"><span>Linha</span>
              <input value={draft.line} maxLength={20} onChange={(e) => set({ line: e.target.value })} />
            </label>
          </div>
          <label className="g-field"><span>Descrição (obrigatória)</span>
            <textarea rows={2} maxLength={300} value={draft.description} placeholder="Rua do Riachuelo interditada para obra"
              onChange={(e) => set({ description: e.target.value })} />
          </label>
          <label className="g-field"><span>Evidência (opcional)</span>
            <input maxLength={300} value={draft.evidence} placeholder="Relato do operador" onChange={(e) => set({ evidence: e.target.value })} />
          </label>
          <div className="g-row">
            <label className="g-field narrow"><span>Veículo (opcional)</span>
              <input maxLength={20} value={draft.vehicleId} onChange={(e) => set({ vehicleId: e.target.value })} />
            </label>
            <label className="g-field narrow"><span>Parada GTFS (opcional)</span>
              <input maxLength={40} value={draft.stopId} onChange={(e) => set({ stopId: e.target.value })} />
            </label>
          </div>
          <p className="g-sub">Local (opcional, usado no mapa e numa eventual interdição)</p>
          <LocationPicker lat={draft.lat} lng={draft.lng} onChange={(lat, lng) => set({ lat, lng })} />
          <FormError error={error} />
          <div className="g-row end">
            <button type="submit" className="g-primary" disabled={busy}>{busy ? "Cadastrando e triando…" : "Cadastrar evento"}</button>
          </div>
        </form>
      )}
    </Panel>
  );
}

/* ---------- Fila ---------- */

type QueueFilter = "todos" | "pendentes" | "decididos";
const FILTER_LABEL: Record<QueueFilter, string> = { todos: "Todos", pendentes: "Pendentes", decididos: "Decididos" };

function EventQueue({ events, operator, perform, onDone }: { events: EventRecord[] | null; operator: string; perform: Perform; onDone: () => Promise<void> }) {
  const [filter, setFilter] = useState<QueueFilter>("pendentes");
  const all = events ?? [];
  const counts: Record<QueueFilter, number> = {
    todos: all.length,
    pendentes: all.filter((r) => !r.decision).length,
    decididos: all.filter((r) => r.decision).length,
  };
  const shown = all.filter((r) => (filter === "todos" ? true : filter === "pendentes" ? !r.decision : Boolean(r.decision)));

  return (
    <Panel kicker="Nível 3 · Triagem" title="Fila de eventos">
      <div className="g-tabs" role="tablist" aria-label="Filtro da fila">
        {(Object.keys(FILTER_LABEL) as QueueFilter[]).map((f) => (
          <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}>
            {FILTER_LABEL[f]} <span className="g-count">{counts[f]}</span>
          </button>
        ))}
      </div>
      {events === null ? (
        <p className="g-muted">Carregando eventos…</p>
      ) : shown.length === 0 ? (
        <p className="g-empty">{filter === "pendentes" ? "Nada pendente. Rode a detecção no replay ou cadastre um evento." : "Nenhum evento aqui."}</p>
      ) : (
        <ul className="g-list">
          {shown.map((r) => <EventCard key={r.event.id} record={r} operator={operator} perform={perform} onDone={onDone} />)}
        </ul>
      )}
    </Panel>
  );
}

function EventCard({ record, operator, perform, onDone }: { record: EventRecord; operator: string; perform: Perform; onDone: () => Promise<void> }) {
  const { event, triage, decision } = record;
  const replay = isReplayEvent(event);
  const source = triageSource(triage.model);

  return (
    <li className={`g-card${decision ? " decided" : ""}`}>
      <div className="g-card-top">
        <span className={`g-kind k-${event.kind}`}>{KIND_LABEL[event.kind]}</span>
        {event.line && <span className="g-line">Linha {event.line}</span>}
        <span className="g-tag">{replay ? `Detector ${event.detector}` : "Cadastro manual"}</span>
        <span className="g-tag">Confiança {percent(event.confidence)}</span>
        <span className="g-id">{event.id}</span>
      </div>
      {replay ? (
        <p className="g-time sim"><strong>Replay</strong> {formatRio(event.detectedAt)} · horário simulado</p>
      ) : (
        <p className="g-time">Cadastrado {formatRio(event.detectedAt)} · hora real</p>
      )}
      <p className="g-desc">{event.description}</p>
      <dl className="g-facts">
        <div><dt>Evidência</dt><dd>{evidenceToRio(event.evidence)}</dd></div>
        {event.vehicleId && <div><dt>Veículo</dt><dd>{event.vehicleId}</dd></div>}
        {event.stopId && <div><dt>Parada</dt><dd>{event.stopId}</dd></div>}
        {event.location && <div><dt>Local</dt><dd>{event.location.lat.toFixed(5)}, {event.location.lng.toFixed(5)}</dd></div>}
      </dl>

      <div className={`g-triage${source.isAi ? " ai" : " rule"}`}>
        <div className="g-triage-head">
          <span className="g-triage-badge">{source.label}</span>
          <code title="triage.model">{triage.model}</code>
          <span className={`g-rec ${triage.recommendation}`}>{triage.recommendation === "avisar" ? "Recomenda avisar" : "Recomenda não avisar"}</span>
          <span className="g-muted">confiança {percent(triage.confidence)} · avaliado {formatRioClock(triage.evaluatedAt)} (hora real)</span>
        </div>
        {triage.suggestedText && <p className="g-suggested">“{triage.suggestedText}”</p>}
        {triage.justification && <p className="g-rationale"><strong>Justificativa:</strong> {triage.justification}</p>}
      </div>

      {decision ? (
        <div className="g-decision">
          <p>
            <strong>{VERDICT_LABEL[decision.verdict]}</strong> por {decision.operator} em {formatRio(decision.decidedAt)} (hora real)
          </p>
          {decision.finalText ? <p className="g-final">Aviso publicado: “{decision.finalText}”</p> : <p className="g-muted">Nada publicado ao passageiro.</p>}
          {decision.closureId && <p className="g-muted">Interdição criada: <code>{decision.closureId}</code></p>}
        </div>
      ) : (
        <DecisionForm record={record} operator={operator} perform={perform} onDone={onDone} />
      )}
    </li>
  );
}

function DecisionForm({ record, operator, perform, onDone }: { record: EventRecord; operator: string; perform: Perform; onDone: () => Promise<void> }) {
  const [draft, setDraft] = useState<DecisionDraft>(() => initialDecisionDraft(record));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { triage, event } = record;

  const preview = previewFinalText({
    verdict: draft.verdict,
    recommendation: triage.recommendation,
    suggestedText: triage.suggestedText,
    description: event.description,
    text: draft.text,
  });
  const showText = draft.verdict === "ajustou" || (draft.verdict === "rejeitou" && triage.recommendation === "nao_avisar");

  function pick(verdict: DecisionDraft["verdict"]) {
    setDraft((d) => ({ ...d, verdict, text: verdict === "ajustou" && !d.text ? adjustPrefill(record) : d.text }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const built = buildDecisionBody(record, draft, operator);
    if (!built.ok) return setError(built.error);
    setBusy(true);
    setError(null);
    const outcome = await perform((token) => decideEvent(token, event.id, built.body));
    setBusy(false);
    if (!outcome.ok) return setError(outcome.error);
    await onDone();
  }

  return (
    <form className="g-decide" onSubmit={submit}>
      <div className="g-seg" role="radiogroup" aria-label="Decisão">
        {(["aceitou", "ajustou", "rejeitou"] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={draft.verdict === v} className={`v-${v}`} onClick={() => pick(v)}>
            {v === "aceitou" ? "Aceitar" : v === "ajustou" ? "Ajustar texto" : "Rejeitar"}
          </button>
        ))}
      </div>
      {showText && (
        <label className="g-field">
          <span>{draft.verdict === "ajustou" ? "Texto do aviso (obrigatório)" : "Avisar mesmo assim com o texto (opcional; vazio usa a descrição)"}</span>
          <textarea rows={2} maxLength={240} value={draft.text} placeholder={event.description}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
        </label>
      )}
      <p className={`g-preview${preview ? "" : " none"}`}>
        {preview ? <>Vai publicar ao passageiro: <strong>“{preview}”</strong></> : "Esta decisão não publica aviso."}
      </p>
      <label className="g-check">
        <input type="checkbox" checked={draft.withClosure} onChange={(e) => setDraft({ ...draft, withClosure: e.target.checked })} />
        Criar interdição no roteamento
      </label>
      {draft.withClosure && <ClosureFields draft={draft.closure} onChange={(closure) => setDraft({ ...draft, closure })} />}
      <FormError error={error} />
      <div className="g-row end">
        <span className="g-muted">como {operator.trim() || "?"}</span>
        <button type="submit" className="g-primary" disabled={busy}>{busy ? "Registrando…" : "Registrar decisão"}</button>
      </div>
    </form>
  );
}

/* ---------- Interdições ---------- */

const EMPTY_CLOSURE: StandaloneClosureDraft = {
  kind: "operator",
  reason: "",
  modes: ["bus"],
  radiusMeters: String(DEFAULT_RADIUS_METERS),
  lat: "",
  lng: "",
  endsAt: "",
};

function ClosuresPanel({ closures, operator, perform, onDone }: { closures: Closure[] | null; operator: string; perform: Perform; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<StandaloneClosureDraft>(EMPTY_CLOSURE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const built = buildClosureBody(draft, operator);
    if (!built.ok) return setError(built.error);
    setBusy(true);
    setError(null);
    setSaved(null);
    const outcome = await perform((token) => createClosure(token, built.body));
    setBusy(false);
    if (!outcome.ok) return setError(outcome.error);
    setSaved("Interdição ativa. Peça uma rota no Modo Passageiro passando pelo local para ver o desvio.");
    setDraft(EMPTY_CLOSURE);
    setOpen(false);
    await onDone();
  }

  return (
    <Panel kicker="Roteamento" title="Interdições ativas"
      actions={<button type="button" className="g-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Fechar" : "Nova interdição"}</button>}>
      {saved && <p className="g-banner ok" role="status">{saved}</p>}
      {open && (
        <form className="g-form boxed" onSubmit={submit}>
          <div className="g-row">
            <label className="g-field narrow"><span>Tipo</span>
              <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as StandaloneClosureDraft["kind"] })}>
                <option value="operator">{CLOSURE_KIND_LABEL.operator}</option>
                <option value="planned">{CLOSURE_KIND_LABEL.planned} (jogo, obra)</option>
              </select>
            </label>
          </div>
          <label className="g-field"><span>Motivo (aparece para o passageiro)</span>
            <input maxLength={200} value={draft.reason} placeholder="Rua do Riachuelo interditada para obra"
              onChange={(e) => setDraft({ ...draft, reason: e.target.value })} />
          </label>
          <ClosureFields draft={draft} onChange={(c) => setDraft({ ...draft, ...c })} />
          <FormError error={error} />
          <div className="g-row end">
            <button type="submit" className="g-primary" disabled={busy}>{busy ? "Interditando…" : "Interditar"}</button>
          </div>
        </form>
      )}
      {closures === null ? (
        <p className="g-muted">Carregando interdições…</p>
      ) : closures.length === 0 ? (
        <p className="g-empty">Nenhuma interdição. O roteamento usa todas as vias.</p>
      ) : (
        <ul className="g-list">
          {closures.map((c) => <ClosureItem key={c.id} closure={c} perform={perform} onDone={onDone} />)}
        </ul>
      )}
    </Panel>
  );
}

function ClosureItem({ closure, perform, onDone }: { closure: Closure; perform: Perform; onDone: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function end() {
    setBusy(true);
    setError(null);
    const outcome = await perform((token) => endClosure(token, closure.id));
    setBusy(false);
    setConfirming(false);
    if (!outcome.ok) return setError(outcome.error);
    await onDone();
  }

  return (
    <li className="g-closure">
      <div className="g-closure-main">
        <p className="g-desc">{closure.reason}</p>
        <div className="g-card-top">
          <span className="g-tag">{CLOSURE_KIND_LABEL[closure.kind]}</span>
          {closure.modes.map((m) => <span key={m} className="g-tag mode">{MODE_LABEL[m]}</span>)}
          {closure.eventId && <span className="g-tag">Evento {closure.eventId}</span>}
        </div>
        <p className="g-muted small">
          {closure.zone && <>Raio {closure.zone.radiusMeters} m em {closure.zone.center.lat.toFixed(4)}, {closure.zone.center.lng.toFixed(4)}</>}
          {closure.zone && closure.stopIds?.length ? " · " : ""}
          {closure.stopIds?.length ? `Paradas ${closure.stopIds.join(", ")}` : ""}
        </p>
        <p className="g-muted small">
          {closure.startsAt && `Começa ${formatRio(closure.startsAt)} · `}
          {closure.endsAt ? `Termina ${formatRio(closure.endsAt)}` : "Sem fim definido"}
          {closure.approvedBy && ` · aprovada por ${closure.approvedBy}`}
        </p>
        <FormError error={error} />
      </div>
      <div className="g-closure-actions">
        {confirming ? (
          <>
            <button type="button" className="g-danger" disabled={busy} onClick={end}>{busy ? "Encerrando…" : "Confirmar"}</button>
            <button type="button" className="g-secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancelar</button>
          </>
        ) : (
          <button type="button" className="g-secondary" onClick={() => setConfirming(true)}>Encerrar</button>
        )}
      </div>
    </li>
  );
}

/* ---------- Avisos e CSVs ---------- */

function AlertsPanel({ alerts }: { alerts: PublishedAlert[] | null }) {
  return (
    <Panel kicker="Passageiro" title="Avisos publicados">
      {alerts === null ? (
        <p className="g-muted">Carregando avisos…</p>
      ) : alerts.length === 0 ? (
        <p className="g-empty">Nenhum aviso publicado ainda. Avisos aparecem aqui assim que um operador decide.</p>
      ) : (
        <ul className="g-list">
          {alerts.map((a) => (
            <li key={a.eventId} className="g-alert">
              <div className="g-card-top">
                <span className={`g-kind k-${a.kind}`}>{KIND_LABEL[a.kind]}</span>
                {a.line && <span className="g-line">Linha {a.line}</span>}
              </div>
              <p className="g-desc">{a.text}</p>
              <p className="g-muted small">
                Publicado {formatRio(a.publishedAt)} (hora real)
                {a.replayAt && <> · <span className="g-sim-inline">evento do replay em {formatRio(a.replayAt)} (simulado)</span></>}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

type CsvFile = "eventos" | "decisoes";
const CSV_FILES: Record<CsvFile, { name: string; what: string }> = {
  eventos: { name: "eventos.csv", what: "Cada evento detectado no replay ou cadastrado pelo operador, com evidência e confiança." },
  decisoes: { name: "decisoes.csv", what: "Cada evento decidido: a recomendação da IA (ou da regra) e o que o operador fez." },
};

/** Lê um CSV com campos entre aspas (vírgulas e quebras de linha dentro do texto). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => v !== ""));
}

/** Entregáveis da Trilha 1 para a banca: o que cada arquivo tem, quantas linhas, prévia e download. */
function ExportPanel({ events }: { events: EventRecord[] | null }) {
  const [file, setFile] = useState<CsvFile>("decisoes");
  const [preview, setPreview] = useState<{ file: CsvFile; rows: string[][] } | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const decided = (events ?? []).filter((r) => r.decision);
  const replayCount = (events ?? []).filter((r) => r.event.detector !== MANUAL_DETECTOR).length;
  const verdicts = (["aceitou", "ajustou", "rejeitou"] as const).map((v) => [v, decided.filter((r) => r.decision?.verdict === v).length] as const);
  const count = file === "eventos" ? events?.length ?? 0 : decided.length;
  const signature = (events ?? []).map((r) => r.event.id + (r.decision ? "d" : "")).join();

  useEffect(() => {
    let alive = true;
    fetch(`/api/events/${CSV_FILES[file].name}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((text) => { if (alive) { setPreview({ file, rows: parseCsv(text) }); setCheckedAt(new Date()); } })
      .catch(() => { if (alive) setPreview({ file, rows: [] }); });
    return () => { alive = false; };
  }, [file, signature]);

  const rows = preview?.file === file ? preview.rows : null;
  const header = rows?.[0] ?? [];
  const body = rows?.slice(1).slice(-3).reverse() ?? [];
  const cols = file === "eventos" ? ["id_evento", "tipo", "servico", "confianca", "modelo_detector"] : ["id_evento", "recomendacao", "decisao_humana", "operador", "texto_final"];
  const idx = cols.map((c) => header.indexOf(c));

  return (
    <Panel kicker="Trilha 1 · Entrega para a banca" title="Exportar dados da avaliação">
      <p className="g-muted" style={{ margin: 0 }}>
        Os dois arquivos que a Trilha 1 pede, no formato dos modelos oficiais. Saem na hora, direto dos eventos salvos.
      </p>
      <div className="g-export-stats">
        <div><strong>{events?.length ?? "…"}</strong><span>eventos<br />{replayCount} do replay · {(events?.length ?? 0) - replayCount} manuais</span></div>
        <div><strong>{decided.length}</strong><span>decisões humanas<br />{verdicts.map(([v, n]) => `${n} ${VERDICT_LABEL[v].toLowerCase()}`).join(" · ")}</span></div>
      </div>
      <div className="g-tabs" role="tablist" aria-label="Arquivo">
        {(Object.keys(CSV_FILES) as CsvFile[]).map((f) => (
          <button key={f} type="button" role="tab" aria-selected={file === f} onClick={() => setFile(f)}>{CSV_FILES[f].name}</button>
        ))}
      </div>
      <p className="g-muted small">{CSV_FILES[file].what}</p>
      {rows === null ? (
        <p className="g-muted">Carregando prévia…</p>
      ) : count === 0 || body.length === 0 ? (
        <p className="g-empty">{file === "decisoes" ? "Ainda sem decisões. Decida um evento na fila e ele aparece aqui." : "Ainda sem eventos. Rode a detecção no replay ou cadastre um evento."}</p>
      ) : (
        <div className="g-export-preview">
          <table>
            <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>
              {body.map((r, i) => (
                <tr key={i}>{idx.map((j, k) => <td key={k}>{j >= 0 ? r[j] || "—" : "—"}</td>)}</tr>
              ))}
            </tbody>
          </table>
          <p className="g-muted small">Últimas {body.length} de {count} linhas, só algumas colunas. O arquivo tem as {header.length} colunas do modelo.</p>
        </div>
      )}
      <div className="g-export-actions">
        <a className="g-primary g-export-dl" href={`/api/events/${CSV_FILES[file].name}`} download>Baixar {CSV_FILES[file].name}</a>
        <a className="g-secondary g-export-dl" href={`/api/events/${file === "eventos" ? "decisoes" : "eventos"}.csv`} download>Baixar {file === "eventos" ? "decisoes" : "eventos"}.csv</a>
      </div>
      {checkedAt && <p className="g-muted small">Prévia conferida às {checkedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} (hora real). O download sempre traz o estado atual.</p>}
    </Panel>
  );
}
