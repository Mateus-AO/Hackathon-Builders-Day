import type { Closure, EventRecord } from "@/domain/types";
import { KIND } from "./api";
import type { MapShape } from "./gestor-app";

const W = 1000;
const LINE_COLOR: Record<string, string> = { "483": "#1d4ed8", "557": "#0f766e" };
const M_PER_DEG_LAT = 111_320;

/** Mapa em SVG, sem tiles: traçados do replay, eventos com local e interdições, em projeção equirretangular. */
export function GestorMap({ shapes, records, closures, height }: { shapes: MapShape[]; records: EventRecord[]; closures: Closure[]; height: number }) {
  const pts = [
    ...shapes.flatMap((s) => s.points),
    ...records.flatMap((r) => (r.event.location ? [[r.event.location.lat, r.event.location.lng] as [number, number]] : [])),
    ...closures.flatMap((c) => (c.zone ? [[c.zone.center.lat, c.zone.center.lng] as [number, number]] : [])),
  ];
  if (!pts.length) return <div className="g-map g-empty" style={{ height }}>Sem traçados para mostrar.</div>;
  const lats = pts.map((p) => p[0]);
  const lngs = pts.map((p) => p[1]);
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const spanX = (maxLng - minLng) * k || 0.01;
  const spanY = maxLat - minLat || 0.01;
  const pad = 40;
  const scale = Math.min((W - 2 * pad) / spanX, (height * (W / 600) - 2 * pad) / spanY);
  const H = spanY * scale + 2 * pad;
  const x = (lng: number) => pad + (lng - minLng) * k * scale;
  const y = (lat: number) => pad + (maxLat - lat) * scale;
  const meters = (m: number) => (m / M_PER_DEG_LAT) * scale;

  const label = new Map<string, MapShape>();
  for (const s of shapes) if (!label.has(s.line)) label.set(s.line, s);

  return (
    <div className="g-map" style={{ height }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Mapa com os traçados das linhas do replay, eventos e interdições">
        {shapes.map((s, i) => (
          <polyline key={i} points={s.points.map(([la, ln]) => `${x(ln).toFixed(1)},${y(la).toFixed(1)}`).join(" ")} fill="none" stroke={LINE_COLOR[s.line] ?? "#64748b"} strokeWidth={5} strokeLinejoin="round" strokeLinecap="round" opacity={0.55} />
        ))}
        {[...label.values()].map((s) => {
          const p = s.points[0];
          return p ? (
            <text key={s.line} x={x(p[1]) + 10} y={y(p[0]) - 10} className="g-map-label" fill={LINE_COLOR[s.line] ?? "#64748b"}>{s.line}</text>
          ) : null;
        })}
        {closures.map((c) =>
          c.zone ? (
            <circle key={c.id} cx={x(c.zone.center.lng)} cy={y(c.zone.center.lat)} r={Math.max(12, meters(c.zone.radiusMeters))} fill="rgba(229,67,45,.14)" stroke="#e5432d" strokeWidth={3} strokeDasharray="8 6">
              <title>Interdição: {c.reason}</title>
            </circle>
          ) : null,
        )}
        {records.map((r) => {
          const loc = r.event.location;
          if (!loc) return null;
          const color = !r.decision ? "#ff6f59" : r.decision.finalText ? "#3e3efa" : "#94a3b8";
          return (
            <g key={r.event.id}>
              {!r.decision && <circle className="g-ring" cx={x(loc.lng)} cy={y(loc.lat)} r={12} fill="none" stroke="#ff6f59" strokeWidth={3} />}
              <circle cx={x(loc.lng)} cy={y(loc.lat)} r={10} fill={color} stroke="#fff" strokeWidth={3}>
                <title>{`${KIND[r.event.kind]} · linha ${r.event.line}: ${r.event.description}`}</title>
              </circle>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
