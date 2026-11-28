"use client";

import { useEffect, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import type { AvoidedClosureInfo, LatLng, Place, RankedRoute, RouteSegment } from "@/domain/types";
import { streetPath } from "./street-path";
import { lineColor, lineLabel, lineShape, middleStops, modeName, placeName, rideLegs, toLegs } from "./format";

const RIO_CENTER: [number, number] = [-22.9068, -43.1729];

export type RouteMapProps = {
  route: RankedRoute;
  alternatives?: readonly RankedRoute[];
  origin?: Place;
  destination?: Place;
  avoidedClosures?: readonly AvoidedClosureInfo[];
  size?: "compact" | "tall";
  onSelectRoute?: (route: RankedRoute) => void;
};

function segmentLatLngs(segment: RouteSegment): [number, number][] {
  if (segment.geometry.length >= 2) {
    return segment.geometry.map((p) => [p.lat, p.lng]);
  }
  return [
    [segment.from.location.lat, segment.from.location.lng],
    [segment.to.location.lat, segment.to.location.lng],
  ];
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function pinIcon(L: typeof Leaflet, kind: "origin" | "destination", glyph: string): Leaflet.DivIcon {
  return L.divIcon({
    className: `koe-map-pin ${kind}`,
    html: `<span>${glyph}</span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

function closureIcon(L: typeof Leaflet): Leaflet.DivIcon {
  return L.divIcon({
    className: "koe-map-pin closure",
    html: `<span aria-hidden="true">!</span>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

export function dedupeClosures(closures: readonly AvoidedClosureInfo[]): AvoidedClosureInfo[] {
  const seen = new Set<string>();
  const unique: AvoidedClosureInfo[] = [];
  for (const c of closures) {
    const key = `${c.location.lat.toFixed(4)},${c.location.lng.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(c);
  }
  return unique;
}

function distDeg(a: LatLng, b: LatLng): number {
  return Math.hypot(a.lat - b.lat, a.lng - b.lng);
}

export function RouteMap({ route, alternatives, origin, destination, avoidedClosures = [], size = "tall", onSelectRoute }: RouteMapProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const layerRef = useRef<Leaflet.LayerGroup | null>(null);
  const leafletRef = useRef<typeof Leaflet | null>(null);
  const fittedKeyRef = useRef<string | null>(null);
  const onSelectRef = useRef(onSelectRoute);
  onSelectRef.current = onSelectRoute;
  const [failed, setFailed] = useState(false);
  const [streets, setStreets] = useState<{ routeId: string; paths: Record<string, [number, number][]> }>({ routeId: "", paths: {} });

  // Traçado pelas ruas para os trechos a pé e de ônibus; chega depois e substitui a linha reta.
  useEffect(() => {
    let cancelled = false;
    setStreets({ routeId: route.id, paths: {} });
    for (const leg of toLegs(route.segments)) {
      const mode = leg.first.mode;
      if (mode !== "walk" && mode !== "bus") continue;
      const stops = [leg.first.from.location, ...leg.segments.map((s) => s.to.location)];
      void streetPath(mode === "walk" ? "foot" : "car", stops).then((path) => {
        if (cancelled || !path) return;
        setStreets((cur) => (cur.routeId === route.id ? { routeId: route.id, paths: { ...cur.paths, [leg.key]: path } } : cur));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [route]);

  useEffect(() => {
    let cancelled = false;

    async function mountAndDraw() {
      const host = hostRef.current;
      if (!host) return;

      let L = leafletRef.current;
      if (!L) {
        try {
          const mod = await import("leaflet");
          L = (mod.default ?? mod) as typeof Leaflet;
          if (cancelled) return;
          leafletRef.current = L;
        } catch {
          if (!cancelled) setFailed(true);
          return;
        }
      }

      if (!mapRef.current) {
        const map = L.map(host, {
          center: RIO_CENTER,
          zoom: 12,
          scrollWheelZoom: false,
          zoomAnimation: false,
          attributionControl: true,
        });
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
          maxZoom: 19,
        }).addTo(map);
        mapRef.current = map;
        layerRef.current = L.layerGroup().addTo(map);
      }

      const map = mapRef.current;
      const group = layerRef.current;
      if (!map || !group) return;
      group.clearLayers();

      const boundsPoints: [number, number][] = [];

      // 1. Rotas alternativas no fundo (clicáveis se houver callback).
      if (alternatives) {
        for (const alt of alternatives) {
          if (alt.id === route.id) continue;
          for (const seg of alt.segments) {
            const pts = segmentLatLngs(seg);
            const poly = L.polyline(pts, {
              color: "#7b819e",
              weight: 4,
              opacity: 0.4,
              dashArray: seg.mode === "walk" ? "4 6" : undefined,
            }).addTo(group);
            if (onSelectRef.current) {
              poly.on("click", () => onSelectRef.current?.(alt));
            }
          }
        }
      }

      // 2. Rota principal, uma perna por vez, no formato do modo (igual ao passo a passo):
      //    trilho (metrô/VLT) = cor da linha com dormentes brancos; ônibus = traço cheio; a pé = pontilhado.
      const legs = toLegs(route.segments);
      for (const leg of legs) {
        const first = leg.first;
        const straight = leg.segments.flatMap((seg, i) => (i === 0 ? segmentLatLngs(seg) : segmentLatLngs(seg).slice(1)));
        const pts = (streets.routeId === route.id && streets.paths[leg.key]) || straight;
        boundsPoints.push(...pts);
        const shape = lineShape(first.mode);
        if (shape === "walk") {
          L.polyline(pts, { color: "#6b7094", weight: 5, opacity: 0.95, dashArray: "1 9", lineCap: "round" })
            .bindTooltip("Trecho a pé", { sticky: true })
            .addTo(group);
          continue;
        }
        const color = lineColor(first).bg;
        const label = `${escapeHtml(modeName(first.mode))} ${escapeHtml(lineLabel(first))}`;
        L.polyline(pts, { color: "#ffffff", weight: shape === "rail" ? 11 : 9, opacity: 0.95, lineCap: "round", lineJoin: "round" }).addTo(group);
        L.polyline(pts, { color, weight: shape === "rail" ? 7 : 5, opacity: 1, lineCap: "round", lineJoin: "round" })
          .bindTooltip(label, { sticky: true })
          .addTo(group);
        if (shape === "rail") {
          L.polyline(pts, { color: "#ffffff", weight: 2, opacity: 0.9, dashArray: "6 8", lineCap: "butt", interactive: false }).addTo(group);
        }
      }

      // 3. Uma bolinha por parada: maior no embarque e no desembarque, menor nas intermediárias.
      for (const leg of legs) {
        const first = leg.first;
        if (first.mode === "walk") continue;
        const color = lineColor(first).bg;
        const line = escapeHtml(lineLabel(first));
        for (const stop of middleStops(leg)) {
          L.circleMarker([stop.location.lat, stop.location.lng], { radius: 3.5, color, weight: 2, fillColor: "#ffffff", fillOpacity: 1 })
            .bindTooltip(`${line} · ${escapeHtml(placeName(stop.name, "Parada"))}`)
            .addTo(group);
        }
        const boardLoc = first.from.location;
        const alightLoc = leg.last.to.location;
        L.circleMarker([boardLoc.lat, boardLoc.lng], { radius: 6, color, weight: 3, fillColor: "#ffffff", fillOpacity: 1 })
          .bindTooltip(`Embarque ${line}: ${escapeHtml(placeName(first.from.name, "Parada"))}`)
          .addTo(group);
        L.circleMarker([alightLoc.lat, alightLoc.lng], { radius: 6, color, weight: 3, fillColor: "#ffffff", fillOpacity: 1 })
          .bindTooltip(`Desembarque ${line}: ${escapeHtml(placeName(leg.last.to.name, "Parada"))}`)
          .addTo(group);
      }

      // 4. Interdições evitadas.
      const closures = dedupeClosures(avoidedClosures);
      const originLoc = origin?.location ?? route.segments[0]?.from.location;
      const destLoc = destination?.location ?? route.segments.at(-1)?.to.location;
      for (const closure of closures) {
        const pos: [number, number] = [closure.location.lat, closure.location.lng];
        const reason = closure.reasons[0] ?? "Interdição ativa";
        L.circleMarker(pos, {
          radius: 16,
          color: "#e5432d",
          weight: 2,
          fillColor: "#e5432d",
          fillOpacity: 0.2,
        }).addTo(group);
        L.marker(pos, { icon: closureIcon(L) })
          .bindPopup(`<strong>Interdição evitada</strong><br/>${escapeHtml(reason)}`)
          .addTo(group);
        if (originLoc && destLoc && (distDeg(closure.location, originLoc) < 0.04 || distDeg(closure.location, destLoc) < 0.04)) {
          boundsPoints.push(pos);
        }
      }

      // 5. Pinos de origem e destino.
      if (originLoc) {
        const pos: [number, number] = [originLoc.lat, originLoc.lng];
        boundsPoints.push(pos);
        L.marker(pos, { icon: pinIcon(L, "origin", "A") })
          .bindTooltip(`Origem: ${escapeHtml(placeName(origin?.name, "Você"))}`)
          .addTo(group);
      }
      if (destLoc) {
        const pos: [number, number] = [destLoc.lat, destLoc.lng];
        boundsPoints.push(pos);
        L.marker(pos, { icon: pinIcon(L, "destination", "B") })
          .bindTooltip(`Destino: ${escapeHtml(placeName(destination?.name, "Destino"))}`)
          .addTo(group);
      }

      const fitKey = `${route.id}:${originLoc?.lat ?? ""},${originLoc?.lng ?? ""}:${destLoc?.lat ?? ""},${destLoc?.lng ?? ""}`;
      if (fittedKeyRef.current !== fitKey) {
        fittedKeyRef.current = fitKey;
        if (boundsPoints.length >= 2) {
          map.fitBounds(L.latLngBounds(boundsPoints), { padding: [36, 36], maxZoom: 16 });
        } else if (boundsPoints.length === 1) {
          map.setView(boundsPoints[0]!, 14);
        }
      }
      map.invalidateSize();
    }

    void mountAndDraw();

    return () => {
      cancelled = true;
    };
  }, [route, alternatives, origin, destination, avoidedClosures, streets]);

  useEffect(() => {
    return () => {
      mapRef.current?.stop();
      mapRef.current?.remove();
      mapRef.current = null;
      layerRef.current = null;
      fittedKeyRef.current = null;
    };
  }, []);

  const rides = rideLegs(route.segments);
  const closuresCount = dedupeClosures(avoidedClosures).length;

  return (
    <figure className={`koe-map-card ${size}`} aria-label="Mapa interativo da rota">
      {failed ? (
        <div className="koe-map-fallback">Não foi possível carregar o mapa agora.</div>
      ) : (
        <div ref={hostRef} className="koe-map-canvas" />
      )}
      <figcaption className="koe-map-legend">
        <span className="koe-map-key">
          <span className="koe-map-swatch origin" aria-hidden="true">A</span>
          Origem
        </span>
        <span className="koe-map-key">
          <span className="koe-map-swatch destination" aria-hidden="true">B</span>
          Destino
        </span>
        {rides.map((l) => (
          <span key={l.key} className="koe-map-key">
            <span className={`koe-map-line ${lineShape(l.first.mode)}`} style={{ background: lineColor(l.first).bg }} aria-hidden="true" />
            {modeName(l.first.mode)} {lineLabel(l.first)}
          </span>
        ))}
        <span className="koe-map-key">
          <span className="koe-map-line walk" aria-hidden="true" />
          A pé
        </span>
        {closuresCount > 0 && (
          <span className="koe-map-key bad">
            <span className="koe-map-swatch closure" aria-hidden="true">!</span>
            {closuresCount === 1 ? "1 interdição evitada" : `${closuresCount} interdições evitadas`}
          </span>
        )}
      </figcaption>
    </figure>
  );
}
