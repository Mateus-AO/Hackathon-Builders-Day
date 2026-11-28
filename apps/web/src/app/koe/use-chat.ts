"use client";

import { useCallback, useRef, useState } from "react";
import type { ChatResponse, LatLng, Place } from "@/domain/types";
import { useProgress } from "./use-progress";

export type Gps = { state: "off" } | { state: "asking" } | { state: "on"; location: LatLng; inRio: boolean } | { state: "denied" };
export type Turn = { from: "user" | "koe"; text: string };

/** Mesma caixa do servidor (`src/lib/chat/places.ts`): fora dela o GPS é ignorado como origem. */
export function isInRio({ lat, lng }: LatLng): boolean {
  return lat >= -23.09 && lat <= -22.74 && lng >= -43.8 && lng <= -43.09;
}

const TIMEOUT_MS = 25_000;

function userId(): string {
  const key = "koe-user-id";
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
}

async function ask(text: string, location: LatLng | undefined, cancel: AbortSignal): Promise<ChatResponse | string | null> {
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channel: "web", userId: userId(), text, location }),
      signal: AbortSignal.any([cancel, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : null;
      return msg ?? "Não consegui responder agora. Tente de novo em instantes.";
    }
    return data as ChatResponse;
  } catch (cause) {
    if (cancel.aborted) return null;
    if (cause instanceof DOMException && cause.name === "TimeoutError") return "O koé demorou demais para responder. Tente de novo.";
    return "Sem conexão com o koé. Confira a internet e tente de novo.";
  }
}

async function askRoutes(origin: Place, destination: Place, cancel: AbortSignal): Promise<ChatResponse | string | null> {
  try {
    const res = await fetch("/api/routes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ origin, destination }),
      signal: AbortSignal.any([cancel, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : null;
      return msg ?? "Não consegui calcular rotas agora. Tente de novo em instantes.";
    }
    return data as ChatResponse;
  } catch (cause) {
    if (cancel.aborted) return null;
    if (cause instanceof DOMException && cause.name === "TimeoutError") return "O Koé demorou demais para responder. Tente de novo.";
    return "Sem conexão com o Koé. Confira a internet e tente de novo.";
  }
}

export function useChat() {
  const [busy, setBusy] = useState(false);
  const { progress, start, finish } = useProgress();
  const [gps, setGps] = useState<Gps>({ state: "off" });
  const [turns, setTurns] = useState<Turn[]>([]);
  const [answer, setAnswer] = useState<ChatResponse | null>(null);
  // Guardas em ref: os botões podem chamar `send` com um estado antigo na closure.
  const busyRef = useRef(false);
  const gpsRef = useRef<Gps>(gps);
  const reqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const say = useCallback((text: string) => setTurns((t) => [...t, { from: "koe", text }]), []);

  const send = useCallback(
    async (message: string, location?: LatLng) => {
      const clean = message.trim();
      if (!clean || busyRef.current) return;
      const controller = new AbortController();
      abortRef.current = controller;
      const myId = ++reqIdRef.current;
      busyRef.current = true;
      setBusy(true);
      setTurns((t) => [...t, { from: "user", text: clean }]);
      const g = gpsRef.current;
      const loc = location ?? (g.state === "on" && g.inRio ? g.location : undefined);
      start();
      const res = await ask(clean, loc, controller.signal);
      if (reqIdRef.current !== myId || res === null) return;
      await finish();
      if (reqIdRef.current !== myId) return;
      busyRef.current = false;
      setBusy(false);
      if (typeof res === "string") return say(res);
      say(res.message);
      setAnswer(res);
    },
    [say, start, finish],
  );

  const askGps = useCallback(
    (then?: (loc: LatLng) => void) => {
      if (!("geolocation" in navigator)) {
        gpsRef.current = { state: "denied" };
        setGps(gpsRef.current);
        return;
      }
      setGps({ state: "asking" });
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const location = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          const next: Gps = { state: "on", location, inRio: isInRio(location) };
          gpsRef.current = next;
          setGps(next);
          if (!next.inRio) {
            say("Sua localização está fora do município do Rio, então não dá para usar como origem. Diga um bairro, estação ou ponto.");
            return;
          }
          then?.(location);
        },
        () => {
          gpsRef.current = { state: "denied" };
          setGps(gpsRef.current);
          say("Não consegui sua localização. Diga de onde você sai: um bairro, estação ou ponto.");
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
      );
    },
    [say],
  );

  const loadByCoords = useCallback(
    async (origin: Place, destination: Place) => {
      if (busyRef.current) return;
      const controller = new AbortController();
      abortRef.current = controller;
      const myId = ++reqIdRef.current;
      busyRef.current = true;
      setBusy(true);
      const from = origin.name?.trim() || "origem";
      const to = destination.name?.trim() || "destino";
      setTurns([{ from: "user", text: `De ${from} para ${to}` }]);
      setAnswer(null);
      start();
      const res = await askRoutes(origin, destination, controller.signal);
      if (reqIdRef.current !== myId || res === null) return;
      await finish();
      if (reqIdRef.current !== myId) return;
      busyRef.current = false;
      setBusy(false);
      if (typeof res === "string") return say(res);
      say(res.message);
      setAnswer(res);
    },
    [say, start, finish],
  );

  const reset = useCallback(() => {
    reqIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    busyRef.current = false;
    setBusy(false);
    setTurns([]);
    setAnswer(null);
  }, []);

  return { busy, progress, gps, turns, answer, send, loadByCoords, askGps, reset };
}

export type Chat = ReturnType<typeof useChat>;
