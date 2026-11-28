"use client";

import { useEffect, useMemo, useState } from "react";
import type { LatLng, RankedRoute, RouteSegment } from "@/domain/types";
import { fare, lineColor, lineLabel, minutes, placeName, walkSeconds } from "./format";
import { Badge, Close } from "./ui";

function km(a: LatLng, b: LatLng) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function segKm(s: RouteSegment) {
  let d = 0;
  for (let i = 1; i < s.geometry.length; i++) d += km(s.geometry[i - 1]!, s.geometry[i]!);
  return d;
}
const fmtKm = (d: number) => `${d.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`;
const clock = (d: Date) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/**
 * Rota atual: anda pelas paradas da rota escolhida, acelerado. Não é GPS ao vivo,
 * por isso a tela diz que é simulação.
 */
export function Viagem({ route, origin, destination, onExit, onDone }: { route: RankedRoute; origin?: string; destination?: string; onExit: () => void; onDone: () => void }) {
  const from = placeName(origin, "Você");
  const to = placeName(destination, "Destino");
  const segs = route.segments;
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(true);
  const last = segs.length;

  const stops = useMemo(() => {
    const start = Date.now();
    let t = 0;
    return [{ name: from, at: new Date(start) }, ...segs.map((s, i) => {
      t += s.durationSeconds;
      return { name: i === segs.length - 1 ? to : placeName(s.to.name, "Parada"), at: new Date(start + t * 1000) };
    })];
  }, [segs, from, to]);

  useEffect(() => {
    if (!playing) return;
    const iv = setInterval(() => setPos((p) => Math.min(last, p + 0.5)), 1700);
    return () => clearInterval(iv);
  }, [playing, last]);
  useEffect(() => {
    if (pos >= last) setPlaying(false);
  }, [pos, last]);

  const done = pos >= last;
  const idx = Math.floor(pos);
  const seg = segs[Math.min(idx, last - 1)]!;
  const nextSeg = segs[idx + 1];
  const onStop = pos === idx;
  const pct = Math.round((pos / last) * 100);
  const distance = segs.reduce((d, s) => d + segKm(s), 0);
  const walkKm = segs.filter((s) => s.mode === "walk").reduce((d, s) => d + segKm(s), 0);

  // O que fazer agora.
  let cue = "Você chegou!";
  let urgent = false;
  let code: RouteSegment | null = null;
  if (!done) {
    if (seg.mode === "walk") cue = `Ande até ${placeName(seg.to.name, idx === last - 1 ? to : "o próximo ponto")}`;
    else {
      code = seg;
      let rest = 0;
      for (let i = idx; i < last && segs[i]!.mode === seg.mode && (segs[i] as { line?: string }).line === seg.line; i++) rest++;
      const alight = placeName(segs[idx + rest - 1]!.to.name, "a parada");
      const boarding = idx === 0 || segs[idx - 1]!.mode !== seg.mode || (segs[idx - 1] as { line?: string }).line !== seg.line;
      if (boarding && onStop) cue = `Entre no ${lineLabel(seg)} em ${placeName(seg.from.name, "o ponto")}`;
      else if (rest <= 1) {
        cue = `Desça na próxima: ${alight}`;
        urgent = true;
      } else cue = `Desça em ${alight} · faltam ${rest} paradas`;
      if (nextSeg && rest === 1 && !onStop) urgent = true;
    }
  }
  const c = code ? lineColor(code) : null;

  return (
    <>
      <header className="koe-header">
        <div className="koe-header-row">
          <button type="button" className="koe-exit" onClick={onExit}>
            <Close />
            Encerrar
          </button>
          <span className="koe-trip-to">
            Indo para <strong>{to}</strong> · chega <strong>{clock(stops[last]!.at)}</strong>
          </span>
        </div>
        <div className="koe-now">
          <span>{done ? "Viagem concluída" : onStop ? "Você está em" : "Próxima parada"}</span>
          <strong>{done ? to : onStop ? stops[idx]!.name : stops[idx + 1]!.name}</strong>
        </div>
        <div className="koe-progress" role="img" aria-label={`Viagem ${pct}% concluída`}>
          <span style={{ width: `${pct}%` }} />
        </div>
      </header>

      <div className={`koe-cue ${urgent ? "urgent" : done ? "done" : ""}`} role="status">
        {c && code && <Badge code={lineLabel(code)} bg={urgent ? "rgba(0,0,0,.25)" : c.bg} ink={c.ink} />}
        <span>{cue}</span>
      </div>

      <main className="koe-main">
        {done && (
          <section className="koe-summary-card" aria-label="Resumo da viagem">
            <h2>Resumo da viagem</h2>
            <dl>
              <div>
                <dt>Custo</dt>
                <dd>{fare(route.fareCents)}</dd>
              </div>
              <div>
                <dt>Tempo</dt>
                <dd>{minutes(route.durationSeconds)}</dd>
              </div>
              <div>
                <dt>Distância</dt>
                <dd>{fmtKm(distance)}</dd>
              </div>
            </dl>
            <p>
              {fmtKm(walkKm)} a pé ({minutes(walkSeconds(segs))}) · {fmtKm(distance - walkKm)} de transporte
            </p>
            <button type="button" className="koe-btn" onClick={onDone}>
              Concluir
            </button>
          </section>
        )}
        <ol className="koe-live" aria-label="Paradas da viagem">
          {stops.map((st, i) => {
            const passed = i < pos;
            const s = segs[Math.min(i, last - 1)]!;
            const color = i === last ? "var(--koe-primary)" : s.mode === "walk" ? "#9396b3" : lineColor(s).bg;
            return (
              <li key={i} className={passed ? "passed" : ""}>
                <span className="koe-live-time">{clock(st.at)}</span>
                <span className="koe-live-rail">
                  {i < last && <span className={`koe-live-bar ${s.mode === "walk" ? "walk" : ""}`} style={{ background: s.mode === "walk" ? undefined : passed && i + 1 <= pos ? "#cdd0e0" : color }} />}
                  <span className="koe-live-node" style={{ borderColor: passed ? "#cdd0e0" : color }} />
                  {pos === i && <span className="koe-here" aria-label="Você está aqui" />}
                  {pos === i + 0.5 && <span className="koe-here mid" aria-label="Você está aqui" />}
                </span>
                <span className="koe-live-name">{st.name}</span>
              </li>
            );
          })}
        </ol>
      </main>

      <div className="koe-footer">
        <span className="koe-note">Simulação da viagem, acelerada</span>
        <button type="button" className="koe-btn ghost small" onClick={() => !done && setPlaying((p) => !p)}>
          {playing ? "Pausar" : done ? "Fim" : "Continuar"}
        </button>
        <button
          type="button"
          className="koe-btn ghost small"
          onClick={() => {
            setPos(0);
            setPlaying(true);
          }}
        >
          Reiniciar
        </button>
      </div>
    </>
  );
}
