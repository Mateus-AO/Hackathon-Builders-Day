import type { Closure, EventKind, EventRecord, LatLng, NewClosure } from "@/domain/types";
import type { DecisionBody, ManualEventBody } from "./format";

export type ReplayWindow = { lines: string[]; from: string; to: string; defaultAt: string };
export type PublishedAlert = {
  eventId: string;
  line: string;
  kind: EventKind;
  text: string;
  publishedAt: string;
  replayAt?: string;
  location?: LatLng;
};
export type DetectResult = { replay: true; simulatedAt: string; source: string; events: EventRecord[] };

/** Erro de uma chamada; `status` 401 pede o token do gestor. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const { token, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (rest.body) headers.set("content-type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(path, { ...rest, headers, cache: "no-store" });
  } catch {
    throw new ApiError(0, "Sem conexão com o servidor.");
  }
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message = data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : `HTTP ${response.status}`;
    throw new ApiError(response.status, message);
  }
  return data as T;
}

export const listEvents = () => call<{ events: EventRecord[]; replay: ReplayWindow }>("/api/events");
export const listClosures = () => call<{ closures: Closure[] }>("/api/closures");
export const listAlerts = () => call<{ alerts: PublishedAlert[] }>("/api/alerts");

export const detectEvents = (token: string, line: string, at: string) =>
  call<DetectResult>("/api/events/detect", { method: "POST", token, body: JSON.stringify({ line, at }) });

export const createEvent = (token: string, body: ManualEventBody) =>
  call<{ record: EventRecord }>("/api/events", { method: "POST", token, body: JSON.stringify(body) });

export const decideEvent = (token: string, id: string, body: DecisionBody) =>
  call<{ record: EventRecord }>(`/api/events/${encodeURIComponent(id)}/decision`, { method: "POST", token, body: JSON.stringify(body) });

export const createClosure = (token: string, body: NewClosure) =>
  call<{ closure: Closure }>("/api/closures", { method: "POST", token, body: JSON.stringify(body) });

export const endClosure = (token: string, id: string) =>
  call<void>(`/api/closures/${encodeURIComponent(id)}`, { method: "DELETE", token });
