import type { Closure, EventKind, EventRecord, LatLng, SegmentMode } from "@/domain/types";

/** Aviso publicado, como `GET /api/alerts` devolve. */
export type Alert = { eventId: string; line: string; kind: EventKind; text: string; publishedAt: string; replayAt?: string; location?: LatLng };

export type ReplayWindow = { lines: string[]; from: string; to: string; defaultAt: string };

export type DecisionInput = {
  verdict: "aceitou" | "ajustou" | "rejeitou";
  operator: string;
  text?: string;
  closure?: { radiusMeters: number; modes: SegmentMode[] };
};

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}, token = ""): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(path, { ...init, headers, cache: "no-store" });
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(body.error ?? `Erro ${res.status}`, res.status);
  return body as T;
}

export const api = {
  events: () => call<{ events: EventRecord[]; replay: ReplayWindow }>("/api/events"),
  alerts: () => call<{ alerts: Alert[] }>("/api/alerts"),
  closures: () => call<{ closures: Closure[] }>("/api/closures"),
  detect: (line: string, at: string, token: string) =>
    call<{ events: EventRecord[]; simulatedAt: string; source: string }>("/api/events/detect", { method: "POST", body: JSON.stringify({ line, at }) }, token),
  addEvent: (body: { kind: EventKind; line: string; description: string; stopId?: string; location?: LatLng }, token: string) =>
    call<{ record: EventRecord }>("/api/events", { method: "POST", body: JSON.stringify(body) }, token),
  decide: (id: string, body: DecisionInput, token: string) =>
    call<{ record: EventRecord }>(`/api/events/${encodeURIComponent(id)}/decision`, { method: "POST", body: JSON.stringify(body) }, token),
  endClosure: (id: string, token: string) => call<void>(`/api/closures/${encodeURIComponent(id)}`, { method: "DELETE" }, token),
};

const RIO = "America/Sao_Paulo";

/** Hora no fuso do Rio, `HH:MM`. */
export const rioTime = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: RIO, hour: "2-digit", minute: "2-digit" });

/** Instante do relógio da demo (segundos desde a meia-noite do Rio) em ISO com fuso, no sábado do replay. */
export function demoIso(seconds: number): string {
  const s = Math.round(seconds);
  const p = (n: number) => String(n).padStart(2, "0");
  return `2026-11-21T${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}-03:00`;
}

export const fmtClock = (seconds: number, withSeconds = false) => {
  const s = Math.round(seconds);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}${withSeconds ? ":" + p(s % 60) : ""}`;
};

export const KIND: Record<EventKind, string> = {
  atraso: "Atraso",
  viagem_nao_saiu: "Viagem não saiu",
  desvio: "Desvio de rota",
  comboio: "Comboio",
  buraco: "Buraco no intervalo",
  interdicao: "Interdição",
};

/** O detector roda sobre o replay; o resto é hora real. */
export const isReplay = (r: EventRecord) => r.event.detector !== "manual";
/** A regra de reserva não é IA, e a tela tem de dizer isso. */
export const isRule = (r: EventRecord) => r.triage.model.startsWith("regra");
