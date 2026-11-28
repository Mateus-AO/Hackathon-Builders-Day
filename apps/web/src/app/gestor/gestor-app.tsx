"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Closure, EventKind, EventRecord, HumanVerdict, LatLng, SegmentMode } from "@/domain/types";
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
  cleanStopName,
  CLOSURE_KIND_LABEL,
  CSV_COLUMN_LABEL,
  DEFAULT_RADIUS_METERS,
  EVENT_KINDS,
  evidenceToRio,
  eventLabel,
  formatRio,
  formatRioClock,
  initialDecisionDraft,
  isReplayEvent,
  KIND_LABEL,
  mapUrl,
  MAX_RADIUS_METERS,
  MODE_LABEL,
  nearestPlace,
  parseClosureReason,
  percent,
  previewFinalText,
  replaySteps,
  SEGMENT_MODES,
  sortQueue,
  csvCellLabel,
  triageBadge,
  triageSource,
  VERDICT_LABEL,
  verdictOptions,
  type VerdictOption,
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

export type PlaceOption = { name: string; detail: string; location: LatLng };
const PlacesContext = createContext<PlaceOption[]>([]);

/** Chave antiga (sessão no navegador); só é limpa ao sair. A sessão agora é um cookie httpOnly. */
const SESSION_KEY = "koe-gestor-session";

type PageId = "fila" | "detectar" | "interdicoes" | "avisos" | "exportar" | "conta";
const NAV: { id: PageId; label: string; short: string; icon: string }[] = [
  { id: "fila", label: "Fila de eventos", short: "Fila", icon: "M4 6h16M4 12h10M4 18h6M15 17l2 2 4-4" },
  { id: "detectar", label: "Detectar e cadastrar", short: "Detectar", icon: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3M11 8v6M8 11h6" },
  { id: "interdicoes", label: "Interdições", short: "Interdições", icon: "M12 3 2.5 20h19L12 3zM12 10v4M12 17h.01" },
  { id: "avisos", label: "Avisos publicados", short: "Avisos", icon: "M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1zM16 8a5 5 0 0 1 0 8" },
  { id: "exportar", label: "Exportar (Trilha 1)", short: "Exportar", icon: "M12 3v12M7 10l5 5 5-5M4 21h16" },
  { id: "conta", label: "Conta e aparência", short: "Conta", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" },
];

const NavIcon = ({ d }: { d: string }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

/** Faixa fixa em toda largura: o replay nunca pode ser confundido com a operação ao vivo. */
function ReplayBar({ always }: { always?: boolean }) {
  return (
    <p className={`g-replay-bar${always ? " always" : ""}`} role="note">
      <strong>Replay</strong>
      <span>sábado 21/11/2026 · não é a operação ao vivo</span>
    </p>
  );
}

function usePage(): PageId {
  const [page, setPage] = useState<PageId>("fila");
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1);
      setPage(NAV.some((n) => n.id === h) ? (h as PageId) : "fila");
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  return page;
}

function useTheme(): [boolean, () => void] {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(initialDark()), []);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  return [
    dark,
    () => {
      setDark(!dark);
      writeStorage(THEME_KEY, dark ? "light" : "dark");
    },
  ];
}

/** Painel; só é renderizado pelo servidor com cookie de sessão válido (ver page.tsx). */
export function GestorApp({ places, operator }: { places: PlaceOption[]; operator: string }) {
  const [dark, toggleTheme] = useTheme();

  async function logout() {
    await fetch("/api/gestor/login", { method: "DELETE" }).catch(() => undefined);
    writeStorage(SESSION_KEY, "");
    writeStorage(TOKEN_KEY, "");
    window.location.assign("/gestor/entrar");
  }

  return (
    <PlacesContext.Provider value={places}>
      <Console operator={operator} dark={dark} onTheme={toggleTheme} onLogout={() => void logout()} />
    </PlacesContext.Provider>
  );
}

/** Tela de entrada em /gestor/entrar. O servidor confere tudo e grava o cookie de sessão. */
export function GestorLogin() {
  useTheme();
  return (
    <Login
      onLogin={(user) => {
        writeStorage(OPERATOR_KEY, user);
        window.location.assign("/gestor");
      }}
    />
  );
}

function Login({ onLogin }: { onLogin: (user: string) => void }) {
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/gestor/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ user: user.trim(), password, token: token.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { operator?: string; error?: string };
      if (!res.ok || !data.operator) throw new Error(data.error ?? `HTTP ${res.status}`);
      onLogin(data.operator);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="g-shell">
      <ReplayBar always />
      <div className="g-login-page">
      <form className="g-login" onSubmit={submit}>
        <div className="g-login-brand"><KoeLogo height={40} color="var(--koe-primary)" /><span>Gestor Público</span></div>
        <h1>Entrar no painel da Prefeitura</h1>
        <p className="g-lede">Sessão do replay de sábado, 21/11/2026.</p>
        <p className="g-muted">Acesso para operadores. Seu usuário vira o nome do operador em cada decisão registrada.</p>
        <label className="g-field"><span>Usuário</span>
          <input autoComplete="username" required minLength={2} maxLength={60} value={user} onChange={(e) => setUser(e.target.value)} placeholder="ana.souza" />
        </label>
        <label className="g-field"><span>Senha</span>
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label className="g-field"><span>Token do gestor</span>
          <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Token que a SMTR passou para o hackathon" />
        </label>
        <FormError error={error} />
        <button type="submit" className="g-primary" disabled={busy}>{busy ? "Conferindo…" : "Entrar"}</button>
        <p className="g-muted small">Tudo é conferido no servidor. A sessão dura 12 horas e o token não fica salvo no navegador.</p>
        <Link className="g-secondary g-linkbtn" href="/">Voltar ao app do passageiro</Link>
      </form>
      </div>
    </div>
  );
}

function Console({ operator, dark, onTheme, onLogout }: { operator: string; dark: boolean; onTheme: () => void; onLogout: () => void }) {
  const page = usePage();
  const [authError, setAuthError] = useState<string | null>(null);
  const [events, setEvents] = useState<EventRecord[] | null>(null);
  const [replay, setReplay] = useState<ReplayWindow | null>(null);
  const [closures, setClosures] = useState<Closure[] | null>(null);
  const [alerts, setAlerts] = useState<PublishedAlert[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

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
        // A sessão vai no cookie httpOnly; não há token no navegador.
        const value = await fn("");
        setAuthError(null);
        return { ok: true, value };
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          setAuthError(error.message);
          return { ok: false, error: "Sessão recusada (401). Saia e entre de novo." };
        }
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    [],
  );

  const pending = (events ?? []).filter((r) => !r.decision).length;
  const urgent = (events ?? []).filter((r) => !r.decision && r.triage.recommendation === "avisar").length;
  const counts: Partial<Record<PageId, number>> = { fila: pending, interdicoes: closures?.length ?? 0, avisos: alerts?.length ?? 0 };
  const current = NAV.find((n) => n.id === page) ?? NAV[0]!;

  return (
    <div className="g-shell">
      <div className="g-head">
        <header className="g-topbar">
          <a className="g-brand" href="#fila"><KoeLogo height={30} /><span>Gestor Público</span></a>
          <span className="g-replay-pill"><strong>Replay</strong> sáb., 21/11/2026 · não é a operação ao vivo · GPS gravado, {SOURCE}</span>
          <div className="g-user">
            <span className="g-avatar" role="img" aria-label={`Operador ${operator}`}>{operator[0]?.toUpperCase()}</span>
            <span className="g-user-name">{operator}</span>
            <button type="button" className="g-ghost" onClick={onLogout}>Sair</button>
          </div>
        </header>
        <ReplayBar />
      </div>

      <div className="g-app">
        <nav className="g-nav" aria-label="Seções do painel">
          {NAV.map((n) => {
            const count = counts[n.id];
            return (
              <a key={n.id} href={`#${n.id}`} aria-current={page === n.id ? "page" : undefined} aria-label={count ? `${n.label}, ${count}${n.id === "fila" && urgent > 0 ? `, ${urgent} com a IA recomendando avisar` : ""}` : n.label}>
                <NavIcon d={n.icon} />
                <span className="g-nav-long" aria-hidden="true">{n.label}</span>
                <span className="g-nav-short" aria-hidden="true">{n.short}</span>
                {!!count && <span className={`g-nav-count${n.id === "fila" && urgent > 0 ? " hot" : ""}`} aria-hidden="true">{count}</span>}
              </a>
            );
          })}
          <p className="g-nav-foot">Toda publicação passa por uma pessoa. Detecção sobre GPS gravado (replay).</p>
        </nav>

        <main className="g-page" aria-label={current.label}>
          {authError && (
            <p className="g-banner bad" role="alert">
              <strong>Acesso negado (401).</strong> {authError}. <button type="button" className="g-link" onClick={onLogout}>Sair e entrar de novo</button>
            </p>
          )}
          {loadError && <p className="g-banner bad" role="alert">{loadError}</p>}

          {page === "fila" && <EventQueue events={events} operator={operator} perform={perform} onDone={refresh} />}
          {page === "detectar" && (
            <>
              <DetectPanel replay={replay} perform={perform} onDone={refresh} />
              <ManualEventPanel perform={perform} onDone={refresh} />
            </>
          )}
          {page === "interdicoes" && <ClosuresPanel closures={closures} operator={operator} perform={perform} onDone={refresh} />}
          {page === "avisos" && <AlertsPanel alerts={alerts} />}
          {page === "exportar" && <ExportPanel events={events} />}
          {page === "conta" && <AccountPanel operator={operator} dark={dark} onTheme={onTheme} />}
        </main>
      </div>
    </div>
  );
}

function Panel({ title, kicker, children, actions, className }: { title: string; kicker?: string; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={`g-panel${className ? ` ${className}` : ""}`}>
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

/** Selo de relógio: "Replay" (amarelo, horário simulado) ou "Hora real", do mesmo tamanho para nunca se confundirem. */
function Stamp({ kind }: { kind: "sim" | "real" }) {
  return <span className={`g-stamp ${kind}`}>{kind === "sim" ? "Replay" : "Hora real"}</span>;
}

/** Aviso fixo da barra lateral; repetido no topo das páginas quando a barra vira abas (CSS). */
function GuardNote() {
  return <p className="g-guard">Toda publicação passa por uma pessoa. A detecção roda sobre GPS gravado (replay).</p>;
}

function AccountPanel({ operator, dark, onTheme }: { operator: string; dark: boolean; onTheme: () => void }) {
  return (
    <Panel kicker="Conta" title="Conta e aparência">
      <dl className="g-account">
        <div><dt>Operador</dt><dd>{operator}</dd></div>
        <div><dt>Sessão</dt><dd>Dura 12 horas e vale para este navegador.</dd></div>
        <div><dt>Registro</dt><dd>Seu nome vai na coluna <code>operador</code> do decisoes.csv em cada decisão.</dd></div>
      </dl>
      <div className="g-field">
        <span id="g-theme-label">Aparência</span>
        <div className="g-seg" role="group" aria-labelledby="g-theme-label">
          <button type="button" className="g-segbtn" aria-pressed={!dark} onClick={() => dark && onTheme()}>Tema claro</button>
          <button type="button" className="g-segbtn" aria-pressed={dark} onClick={() => !dark && onTheme()}>Tema escuro</button>
        </div>
      </div>
      <div className="g-row">
        <Link className="g-secondary g-linkbtn" href="/">Abrir o app do passageiro</Link>
      </div>
    </Panel>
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
    <Panel kicker="Replay" title="Rodar detecção no GPS gravado">
      <GuardNote />
      <p className="g-help">
        O detector lê o GPS gravado da SMTR até o instante escolhido e a IA tria cada candidato.{" "}
        <Stamp kind="sim" /> Janela: {replay ? `${formatRioClock(replay.from)} a ${formatRioClock(replay.to)} de sáb., 21/11` : "carregando…"} (horário simulado).
      </p>
      <p className="g-help">
        O resultado cai na <a className="g-inline-link" href="#fila">Fila de eventos</a>, onde você decide o que o passageiro recebe.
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
            {steps.map((s) => <option key={s} value={s}>{formatRioClock(s)} (simulado)</option>)}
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
          <strong>Replay</strong>
          <span>
            Linha {line} às {formatRio(result.simulatedAt)} (horário simulado): {result.events.length === 0
              ? "nenhum candidato neste instante. Tente outro horário."
              : `${result.events.length} ${result.events.length === 1 ? "candidato está" : "candidatos estão"} na Fila de eventos.`} Fonte: {result.source || SOURCE}.
          </span>
          {result.events.length > 0 && <a className="g-banner-link" href="#fila">Ver na fila</a>}
        </p>
      )}
    </Panel>
  );
}

/* ---------- Local e modos ---------- */

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Busca um lugar (pontos das linhas, lugares conhecidos ou endereço no OpenStreetMap) e grava lat/lng. */
function LocationPicker({ lat, lng, onChange, disabled }: { lat: string; lng: string; onChange: (lat: string, lng: string) => void; disabled?: boolean }) {
  const places = useContext(PlacesContext);
  const [query, setQuery] = useState("");
  const [label, setLabel] = useState("");
  const [osm, setOsm] = useState<"idle" | "busy" | string>("idle");
  const listId = useId();
  const q = fold(query.trim());
  const matches = q.length >= 2 ? places.filter((p) => fold(p.name).includes(q)).slice(0, 7) : [];
  const chosen = lat && lng;

  function pick(name: string, location: LatLng) {
    onChange(String(location.lat), String(location.lng));
    setLabel(name);
    setQuery("");
    setOsm("idle");
  }

  async function searchOsm() {
    setOsm("busy");
    try {
      const res = await fetch(`/api/gestor/places?q=${encodeURIComponent(query.trim())}`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { place?: { name?: string; location: LatLng }; error?: string };
      if (!res.ok || !data.place) return setOsm(data.error ?? "Endereço não encontrado");
      pick(data.place.name ?? query.trim(), data.place.location);
    } catch {
      setOsm("Busca de endereço indisponível agora");
    }
  }

  return (
    <div className="g-location">
      {chosen && (
        <p className="g-picked">
          <strong>{label || "Local escolhido"}</strong>
          <span className="g-muted">{Number(lat).toFixed(5)}, {Number(lng).toFixed(5)}</span>
          <button type="button" className="g-link" disabled={disabled} onClick={() => { onChange("", ""); setLabel(""); }}>Trocar</button>
        </p>
      )}
      {!chosen && (
        <div className="g-search">
          <label className="g-field"><span>Buscar local</span>
            <input
              type="search"
              role="combobox"
              aria-expanded={query.trim().length >= 2}
              aria-controls={listId}
              aria-autocomplete="list"
              disabled={disabled}
              value={query}
              placeholder="Rua, ponto de ônibus ou bairro"
              onChange={(e) => { setQuery(e.target.value); setOsm("idle"); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const first = matches[0]; if (first) pick(first.name, first.location); else if (query.trim().length >= 3) void searchOsm(); } }}
            />
          </label>
          {query.trim().length >= 2 && (
            <ul className="g-results" id={listId} role="listbox">
              {matches.map((p) => (
                <li key={`${p.name}|${p.detail}`} role="option" aria-selected={false}>
                  <button type="button" onClick={() => pick(p.name, p.location)}>
                    <strong>{p.name}</strong><span>{p.detail}</span>
                  </button>
                </li>
              ))}
              {query.trim().length >= 3 && (
                <li role="option" aria-selected={false}>
                  <button type="button" onClick={() => void searchOsm()} disabled={osm === "busy"}>
                    <strong>{osm === "busy" ? "Buscando…" : `Buscar “${query.trim()}” como endereço`}</strong>
                    <span>{osm !== "idle" && osm !== "busy" ? osm : "OpenStreetMap, só no município do Rio"}</span>
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
      <details className="g-manual-coords">
        <summary>Digitar coordenadas</summary>
        <div className="g-row">
          <label className="g-field narrow"><span>Latitude</span>
            <input inputMode="decimal" value={lat} disabled={disabled} placeholder="-22.9139" onChange={(e) => { setLabel(""); onChange(e.target.value, lng); }} />
          </label>
          <label className="g-field narrow"><span>Longitude</span>
            <input inputMode="decimal" value={lng} disabled={disabled} placeholder="-43.185" onChange={(e) => { setLabel(""); onChange(lat, e.target.value); }} />
          </label>
        </div>
      </details>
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
          <input type="number" min={1} max={MAX_RADIUS_METERS} step={1} value={draft.radiusMeters}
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
    const { event, triage } = outcome.value.record;
    setSaved(`${eventLabel(event)} cadastrado e triado: a IA ${triage.recommendation === "avisar" ? "recomenda avisar" : "recomenda não avisar"}.`);
    setDraft(EMPTY_EVENT);
    await onDone();
  }

  return (
    <Panel kicker="Operador" title="Cadastrar evento manual"
      actions={<button type="button" className="g-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Fechar" : "Novo evento"}</button>}>
      {!open && <p className="g-muted g-lede-sm">Relato de câmera ou do operador. A IA tria antes de publicar.</p>}
      {saved && (
        <p className="g-banner ok" role="status">
          <span>{saved}</span>
          <a className="g-banner-link" href="#fila">Ver na fila</a>
        </p>
      )}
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

/** O que o operador acabou de registrar, para o banner de sucesso da fila. */
type Registered = { operator: string; verdict: HumanVerdict; published: string };

function EventQueue({ events, operator, perform, onDone }: { events: EventRecord[] | null; operator: string; perform: Perform; onDone: () => Promise<void> }) {
  const [filter, setFilter] = useState<QueueFilter>("pendentes");
  const [selected, setSelected] = useState<string | null>(null);
  /** Só vale em telas estreitas (CSS): "detail" mostra o evento em tela cheia no lugar da lista. */
  const [view, setView] = useState<"list" | "detail">("list");
  const [registered, setRegistered] = useState<Registered | null>(null);
  const [focusNext, setFocusNext] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const scrollBefore = useRef(0);

  const all = events ?? [];
  const counts: Record<QueueFilter, number> = {
    todos: all.length,
    pendentes: all.filter((r) => !r.decision).length,
    decididos: all.filter((r) => r.decision).length,
  };
  const urgent = all.filter((r) => !r.decision && r.triage.recommendation === "avisar").length;
  const shown = sortQueue(all).filter((r) => (filter === "todos" ? true : filter === "pendentes" ? !r.decision : Boolean(r.decision)));
  const current = shown.find((r) => r.event.id === selected) ?? shown[0];

  function open(id: string) {
    scrollBefore.current = window.scrollY;
    setSelected(id);
    setView("detail");
    window.scrollTo(0, 0);
  }
  function back() {
    setView("list");
    requestAnimationFrame(() => {
      window.scrollTo(0, scrollBefore.current);
      listRef.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus();
    });
  }

  async function registeredDecision(info: Registered) {
    setRegistered(info);
    setView("list");
    await onDone();
    setFocusNext(true);
  }

  // Depois de registrar: foco no próximo pendente (ou no banner, se a fila zerou).
  useEffect(() => {
    if (!focusNext) return;
    setFocusNext(false);
    const next = shown.find((r) => !r.decision);
    window.scrollTo(0, 0);
    if (next) {
      setSelected(next.event.id);
      listRef.current?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(next.event.id)}"]`)?.focus();
    } else noticeRef.current?.focus();
  }, [focusNext, shown]);

  return (
    <Panel kicker="Triagem" title="Fila de eventos" className={`view-${view}`}>
      <div className="g-qhead">
        <GuardNote />
        <p className="g-lede-sm">
          {counts.pendentes === 0
            ? "Nenhum evento pendente."
            : <><strong>{counts.pendentes} {counts.pendentes === 1 ? "pendente" : "pendentes"}</strong>{urgent > 0 ? <>, {urgent} com a IA recomendando avisar (no topo da lista).</> : "."}</>}
          {" "}Abra um evento, leia a sugestão da IA e decida o que chega ao passageiro.
        </p>
        {registered && (
          <div className="g-banner ok g-registered" role="status" tabIndex={-1} ref={noticeRef}>
            <p>
              <strong>Decisão de {registered.operator} registrada: {VERDICT_LABEL[registered.verdict]}.</strong>{" "}
              {registered.published ? <>Aviso publicado: “{registered.published}” <a href="#avisos">Ver avisos publicados</a></> : "Nada foi publicado ao passageiro."}
            </p>
            <button type="button" className="g-link" onClick={() => setRegistered(null)}>Fechar</button>
          </div>
        )}
        <div className="g-tabs" role="group" aria-label="Filtro da fila">
          {(Object.keys(FILTER_LABEL) as QueueFilter[]).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {FILTER_LABEL[f]} <span className="g-count">{counts[f]}</span>
            </button>
          ))}
        </div>
      </div>
      {events === null ? (
        <div className="g-skeletons" role="status" aria-label="Carregando eventos">
          {[0, 1, 2].map((i) => <span key={i} className="g-skeleton" />)}
        </div>
      ) : shown.length === 0 ? (
        <p className="g-empty">
          {filter === "pendentes" ? <>Nada pendente. <a className="g-emptylink" href="#detectar">Rodar a detecção no replay ou cadastrar um evento</a></> : "Nenhum evento aqui."}
        </p>
      ) : (
        <div className={`g-queue view-${view}`}>
          <ul className="g-qlist" aria-label="Eventos" ref={listRef}>
            {shown.map((r) => {
              const replay = isReplayEvent(r.event);
              return (
                <li key={r.event.id}>
                  <button type="button" className="g-qitem" data-event-id={r.event.id} aria-current={current?.event.id === r.event.id} onClick={() => open(r.event.id)}>
                    <span className="g-qitem-top">
                      <span className={`g-kind k-${r.event.kind}`}>{KIND_LABEL[r.event.kind]}</span>
                      {r.event.line && <span className="g-line">Linha {r.event.line}</span>}
                    </span>
                    <span className="g-qitem-when"><Stamp kind={replay ? "sim" : "real"} /> {formatRioClock(r.event.detectedAt)}{replay ? " simulado" : " cadastro manual"}</span>
                    <span className="g-qitem-desc">{cleanStopName(r.event.description)}</span>
                    <span className="g-qitem-foot">
                      <span>{replay ? `detector ${percent(r.event.confidence)}` : "relato do operador"}</span>
                      {r.decision ? (
                        <span className="g-rec done">{VERDICT_LABEL[r.decision.verdict]}</span>
                      ) : (
                        <span className={`g-rec ${r.triage.recommendation}`}>{triageBadge(r.triage)}</span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {current && (
            <div className="g-detail-wrap">
              <button type="button" className="g-back" onClick={back}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
                Voltar à fila
              </button>
              <EventCard key={current.event.id} record={current} operator={operator} perform={perform} onRegistered={registeredDecision} />
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

/** Que regra do detector `regras-gps-v1` gera cada tipo, em palavras (README, seção Detector). */
const RULE_TEXT: Partial<Record<EventKind, string>> = {
  comboio: "Dois ônibus da mesma linha passaram no mesmo ponto com menos de 2 min de diferença, nos últimos 10 min.",
  buraco: "O ponto ficou 10 min ou mais sem ônibus, mais que o dobro do intervalo normal da linha.",
  atraso: "Um ônibus ficou parado (num raio de 100 m) por 5 min ou mais, no meio do trajeto.",
  desvio: "Um ônibus ficou a mais de 300 m do traçado oficial por 5 min ou mais.",
};

function EventCard({ record, operator, perform, onRegistered }: { record: EventRecord; operator: string; perform: Perform; onRegistered: (info: Registered) => Promise<void> }) {
  const { event, triage, decision } = record;
  const replay = isReplayEvent(event);
  const source = triageSource(triage.model);

  return (
    <article className={`g-card g-detail${decision ? " decided" : ""}`} aria-label={`Evento: ${cleanStopName(event.description)}`}>
      <div className="g-card-top">
        <span className={`g-kind k-${event.kind}`}>{KIND_LABEL[event.kind]}</span>
        {event.line && <span className="g-line">Linha {event.line}</span>}
      </div>
      <h3 className="g-detail-title">{cleanStopName(event.description)}</h3>

      <ol className="g-steps" aria-label="Como este evento chegou aqui">
        <li>
          <span className="g-step-n" aria-hidden="true">1</span>
          <div>
            <h4>De onde veio</h4>
            {replay ? (
              <p>GPS dos ônibus da <strong>{SOURCE}</strong>, gravado no sábado 21/11 e reproduzido em replay. <span className="g-time sim"><Stamp kind="sim" /> {formatRio(event.detectedAt)} · horário simulado</span></p>
            ) : (
              <p>Relato de um operador no painel. <span className="g-time"><Stamp kind="real" /> Cadastrado {formatRio(event.detectedAt)}</span></p>
            )}
          </div>
        </li>
        <li>
          <span className="g-step-n" aria-hidden="true">2</span>
          <div>
            <h4>Por que virou evento</h4>
            {replay ? (
              <p>O detector disparou a regra de {KIND_LABEL[event.kind].replace(/\s*\(.*\)$/, "").toLowerCase()}. {RULE_TEXT[event.kind] ?? ""}</p>
            ) : (
              <p>Cadastro manual: entra como fato relatado, com confiança 100%.</p>
            )}
            <dl className="g-facts">
              <div><dt>Evidência</dt><dd>{evidenceToRio(event.evidence)}{replay && <> <Stamp kind="sim" /></>}</dd></div>
              <div><dt>{replay ? "Confiança do detector" : "Confiança do relato"}</dt><dd>{percent(event.confidence)}</dd></div>
              {event.vehicleId && <div><dt>Veículo</dt><dd>{event.vehicleId}</dd></div>}
              {event.location && <div><dt>Local</dt><dd><a href={mapUrl(event.location)} target="_blank" rel="noopener noreferrer">Ver no mapa<span className="g-sr"> (abre em nova aba)</span></a></dd></div>}
            </dl>
            <details className="g-tech">
              <summary>Detalhe técnico</summary>
              <p>
                evento <code>{event.id}</code> · detector <code>{event.detector}</code> · triagem <code>{triage.model}</code>
                {event.stopId && <> · parada <code>{event.stopId}</code></>}
              </p>
            </details>
          </div>
        </li>
        <li>
          <span className="g-step-n" aria-hidden="true">3</span>
          <div className={`g-triage${source.isAi ? " ai" : " rule"}`}>
            <h4>{source.isAi ? "O que a IA sugere" : "O que a regra sugere (nenhum modelo respondeu)"}</h4>
            <div className="g-triage-head">
              <span className="g-triage-badge">{source.label}</span>
              <span className={`g-rec ${triage.recommendation}`}>{triage.recommendation === "avisar" ? "Recomenda avisar" : "Recomenda não avisar"}</span>
              <span className="g-muted">confiança da {source.isAi ? "IA" : "regra"} {percent(triage.confidence)} · avaliado {formatRioClock(triage.evaluatedAt)} <Stamp kind="real" /></span>
            </div>
            {triage.justification && <p className="g-rationale"><strong>Por quê:</strong> {triage.justification}</p>}
            {triage.suggestedText && <p className="g-suggested">“{triage.suggestedText}”</p>}
          </div>
        </li>
        <li>
          <span className="g-step-n" aria-hidden="true">4</span>
          <div>
            <h4>{decision ? "Decisão do operador" : "Sua decisão"}</h4>
            {decision ? (
              <div className="g-decision">
                <p><strong>{VERDICT_LABEL[decision.verdict]}</strong> por {decision.operator} em {formatRio(decision.decidedAt)} <Stamp kind="real" /></p>
                {decision.finalText ? <p className="g-final">Aviso publicado: “{decision.finalText}”</p> : <p className="g-muted">Nada publicado ao passageiro.</p>}
                {decision.closureId && <p className="g-muted">Interdição criada no roteamento. <a href="#interdicoes">Ver em Interdições</a></p>}
              </div>
            ) : (
              <DecisionForm record={record} operator={operator} perform={perform} onRegistered={onRegistered} />
            )}
          </div>
        </li>
      </ol>
    </article>
  );
}

function DecisionForm({ record, operator, perform, onRegistered }: { record: EventRecord; operator: string; perform: Perform; onRegistered: (info: Registered) => Promise<void> }) {
  const [draft, setDraft] = useState<DecisionDraft>(() => initialDecisionDraft(record));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groupName = useId();
  const hintId = useId();
  const { triage, event } = record;

  const options = verdictOptions(triage.recommendation);
  const chosen = options.find((o) => o.verdict === draft.verdict);
  const finalText = (verdict: HumanVerdict) =>
    previewFinalText({ verdict, recommendation: triage.recommendation, suggestedText: triage.suggestedText, description: event.description, text: draft.text });
  const preview = chosen ? finalText(chosen.verdict) : "";
  const submitRef = useRef<HTMLButtonElement>(null);

  // Ao escolher, o botão de registrar entra na tela: o operador vê o que falta para concluir.
  useEffect(() => {
    if (draft.verdict) submitRef.current?.scrollIntoView({ block: "nearest" });
  }, [draft.verdict]);

  function pick(option: VerdictOption) {
    setError(null);
    setDraft((d) => ({
      ...d,
      verdict: option.verdict,
      text: option.verdict === "ajustou" && !d.text ? adjustPrefill(record) : d.text,
      withClosure: option.publishes && d.withClosure,
    }));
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
    await onRegistered({ operator: built.body.operator, verdict: built.body.verdict, published: finalText(built.body.verdict) });
  }

  return (
    <form className="g-decide" onSubmit={submit}>
      <fieldset className="g-verdicts">
        <legend>O que o passageiro recebe?</legend>
        {options.map((option) => (
          <label key={option.verdict} className={`g-verdict${draft.verdict === option.verdict ? " on" : ""}`}>
            <input type="radio" name={groupName} value={option.verdict} checked={draft.verdict === option.verdict} onChange={() => pick(option)} />
            <span className="g-verdict-label">{option.label}</span>
            <span className="g-verdict-effect">{option.effect}</span>
            <span className={`g-verdict-tag ${option.publishes ? "pub" : "quiet"}`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {option.publishes ? <path d={NAV[3]!.icon} /> : <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8" />}
              </svg>
              {option.publishes ? "Publica aviso" : "Não publica"}
            </span>
          </label>
        ))}
      </fieldset>
      {chosen && chosen.text !== "none" && (
        <label className="g-field">
          <span>{chosen.text === "required" ? "Texto do aviso (obrigatório)" : "Texto do aviso (opcional; vazio usa a descrição do evento)"}</span>
          <textarea rows={2} maxLength={240} value={draft.text} placeholder={event.description}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
        </label>
      )}
      <div className={`g-preview${preview ? "" : " none"}`} aria-live="polite">
        {!chosen ? (
          <p>Escolha uma opção acima. Aqui aparece o texto exato que o passageiro vai receber.</p>
        ) : preview ? (
          <>
            <p className="g-preview-label">O passageiro recebe exatamente este texto</p>
            <p className="g-preview-text">“{preview}”</p>
          </>
        ) : chosen.publishes ? (
          <p>Escreva o texto do aviso para continuar.</p>
        ) : (
          <p>O passageiro não recebe nenhum aviso. A decisão fica só no registro.</p>
        )}
      </div>
      {chosen?.publishes && (
        <label className="g-check">
          <input type="checkbox" checked={draft.withClosure} onChange={(e) => setDraft({ ...draft, withClosure: e.target.checked })} />
          <span>Criar interdição no roteamento <span className="g-muted">(sai junto com o aviso)</span></span>
        </label>
      )}
      {chosen?.publishes && draft.withClosure && <ClosureFields draft={draft.closure} onChange={(closure) => setDraft({ ...draft, closure })} />}
      <FormError error={error} />
      <div className="g-row end">
        <span className="g-muted" id={hintId}>{chosen ? `Registra como ${operator.trim() || "?"}: “${chosen.label}”` : "Falta escolher uma das três opções acima"}</span>
        <button type="submit" ref={submitRef} className={`g-primary${chosen ? " ready" : ""}`} disabled={busy || !chosen} aria-describedby={hintId}>{busy ? "Registrando…" : "Registrar decisão"}</button>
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
        <p className="g-empty">Nenhuma interdição. O roteamento usa todas as vias. Use “Nova interdição” para bloquear um trecho.</p>
      ) : (
        <ul className="g-list">
          {closures.map((c) => <ClosureItem key={c.id} closure={c} perform={perform} onDone={onDone} />)}
        </ul>
      )}
    </Panel>
  );
}

function ClosureItem({ closure, perform, onDone }: { closure: Closure; perform: Perform; onDone: () => Promise<void> }) {
  const places = useContext(PlacesContext);
  const nearby = closure.zone ? nearestPlace(places, closure.zone.center, Math.max(1500, closure.zone.radiusMeters * 2)) : undefined;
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

  const { replayDate, text: reason } = parseClosureReason(closure.reason);
  const title = cleanStopName(reason);
  const stops = closure.stopIds?.length ?? 0;
  const stopsText = stops ? `${stops} ${stops === 1 ? "parada bloqueada" : "paradas bloqueadas"}` : "";

  return (
    <li className="g-closure">
      <div className="g-closure-main">
        <p className="g-desc">{title}</p>
        <div className="g-card-top">
          {replayDate && <span className="g-time sim"><Stamp kind="sim" /> evento de {replayDate} · horário simulado</span>}
          <span className="g-tag">{CLOSURE_KIND_LABEL[closure.kind]}</span>
          {closure.modes.map((m) => <span key={m} className="g-tag mode">{MODE_LABEL[m]}</span>)}
          {closure.eventId && <span className="g-tag">Veio de um evento da fila</span>}
        </div>
        {(closure.zone || stopsText) && (
          <p className="g-muted small g-when">
            {closure.zone && <span>Raio de {closure.zone.radiusMeters} m</span>}
            {closure.zone && nearby && <span>perto de {nearby.place.name}</span>}
            {stopsText && <span>{stopsText}</span>}
            {closure.zone && <a href={mapUrl(closure.zone.center)} target="_blank" rel="noopener noreferrer">Ver no mapa<span className="g-sr"> (abre em nova aba)</span></a>}
          </p>
        )}
        <p className="g-muted small g-when">
          <Stamp kind="real" /> Criada {formatRio(closure.createdAt)}
          {closure.startsAt && ` · começa ${formatRio(closure.startsAt)}`}
          {closure.endsAt ? ` · termina ${formatRio(closure.endsAt)}` : " · sem término, vale até alguém encerrar"}
          {closure.approvedBy && ` · aprovada por ${closure.approvedBy}`}
        </p>
        <details className="g-tech">
          <summary>Detalhe técnico</summary>
          <p>
            Interdição <code>{closure.id}</code>
            {closure.eventId && <> · evento <code>{closure.eventId}</code></>}
            {stops > 0 && <> · paradas <code>{closure.stopIds!.join(", ")}</code></>}
          </p>
        </details>
        <FormError error={error} />
      </div>
      <div className="g-closure-actions">
        {confirming ? (
          <>
            <button type="button" className="g-danger" disabled={busy} onClick={end}>{busy ? "Encerrando…" : "Confirmar"}</button>
            <button type="button" className="g-secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancelar</button>
          </>
        ) : (
          <button type="button" className="g-danger outline" aria-label={`Encerrar interdição: ${title}`} onClick={() => setConfirming(true)}>Encerrar</button>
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
        <p className="g-empty">Nenhum aviso publicado ainda. Avisos aparecem aqui assim que um operador decide. <a className="g-emptylink" href="#fila">Decidir um evento na fila</a></p>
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
                <Stamp kind="real" /> Publicado {formatRio(a.publishedAt)}
                {a.replayAt && <> · <Stamp kind="sim" /> evento do replay em {formatRio(a.replayAt)} (simulado)</>}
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
  const previewId = useId();
  const decided = (events ?? []).filter((r) => r.decision);
  const replayCount = (events ?? []).filter((r) => r.event.detector !== MANUAL_DETECTOR).length;
  const verdicts = (["aceitou", "ajustou", "rejeitou"] as const).map((v) => [v, decided.filter((r) => r.decision?.verdict === v).length] as const);
  const totals: Record<CsvFile, number> = { eventos: events?.length ?? 0, decisoes: decided.length };
  const count = totals[file];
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
  const cols = file === "eventos" ? ["detectado_em", "tipo", "servico", "confianca", "modelo_detector"] : ["id_evento", "recomendacao", "decisao_humana", "operador", "texto_final"];
  const byId = new Map((events ?? []).map((r) => [r.event.id, r.event]));
  /** Na prévia, o evento aparece por tipo e linha; o id fica só no arquivo. */
  const cell = (r: string[], column: string, j: number) => {
    if (j < 0) return "—";
    const value = r[j] ?? "";
    const known = column === "id_evento" ? byId.get(value) : undefined;
    const row = Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""]));
    return (known ? eventLabel(known) : csvCellLabel(column, value, row)) || "—";
  };
  const idx = cols.map((c) => header.indexOf(c));
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const total = file === "eventos" ? plural(count, "evento", "eventos") : plural(count, "decisão", "decisões");
  const legend = body.length < count ? `Mostrando as ${body.length} mais recentes de ${total} em ${CSV_FILES[file].name},` : `Mostrando ${total} em ${CSV_FILES[file].name},`;

  return (
    <Panel kicker="Trilha 1 · Entrega para a banca" title="Exportar dados da avaliação">
      <p className="g-muted" style={{ margin: 0 }}>
        Os dois arquivos que a Trilha 1 pede, no formato dos modelos oficiais. Saem na hora, direto dos eventos salvos. Escolha um para ver a prévia.
      </p>
      <div className="g-export-stats" role="group" aria-label="Arquivo da prévia">
        {(Object.keys(CSV_FILES) as CsvFile[]).map((f) => (
          <button key={f} type="button" className="g-export-card" aria-pressed={file === f} aria-controls={previewId} onClick={() => setFile(f)}>
            <strong>{events ? totals[f] : "…"}</strong>
            <span>
              <b>{CSV_FILES[f].name}</b>
              {f === "eventos"
                ? <>{plural(totals.eventos, "evento", "eventos")}<br />{replayCount} do replay · {totals.eventos - replayCount} manuais</>
                : <>{plural(totals.decisoes, "decisão humana", "decisões humanas")}<br />{verdicts.map(([v, n]) => `${n} ${VERDICT_LABEL[v].toLowerCase()}`).join(" · ")}</>}
            </span>
          </button>
        ))}
      </div>
      <div id={previewId} className="g-export-body">
        <p className="g-muted small">{CSV_FILES[file].what}</p>
        {rows === null ? (
          <p className="g-muted">Carregando prévia…</p>
        ) : count === 0 || body.length === 0 ? (
          <p className="g-empty">{file === "decisoes" ? "Ainda sem decisões. Decida um evento na fila e ele aparece aqui." : "Ainda sem eventos. Rode a detecção no replay ou cadastre um evento."}</p>
        ) : (
          <div className="g-export-preview">
            <table>
              <caption>Prévia de <code>{CSV_FILES[file].name}</code></caption>
              <thead><tr>{cols.map((c) => <th key={c} scope="col" title={`Coluna ${c} no arquivo`}>{CSV_COLUMN_LABEL[c] ?? c}</th>)}</tr></thead>
              <tbody>
                {body.map((r, i) => (
                  <tr key={i}>{idx.map((j, k) => <td key={k} className={k === cols.length - 1 ? "wrap" : undefined} data-label={CSV_COLUMN_LABEL[cols[k]!] ?? cols[k]}>{cell(r, cols[k]!, j)}</td>)}</tr>
                ))}
              </tbody>
            </table>
            <p className="g-muted small">{legend} só algumas colunas, com os valores em palavras. O arquivo baixado tem as {header.length} colunas do modelo oficial, com os valores originais.</p>
          </div>
        )}
      </div>
      <div className="g-export-actions">
        {(Object.keys(CSV_FILES) as CsvFile[]).map((f) => (
          <a key={f} className="g-primary g-export-dl" href={`/api/events/${CSV_FILES[f].name}`} download>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M4 21h16" /></svg>
            Baixar {CSV_FILES[f].name}
          </a>
        ))}
      </div>
      {checkedAt && <p className="g-muted small">Prévia conferida às {checkedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} (hora real). O download sempre traz o estado atual.</p>}
    </Panel>
  );
}
