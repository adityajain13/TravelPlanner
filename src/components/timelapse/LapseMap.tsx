import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { Feature, FeatureCollection } from "geojson";
import { buildStyle, PROTOMAPS_KEY } from "../../lib/mapStyle";
import { isDark, useTheme } from "../../lib/theme";
import type { LapseStop } from "./route";

maplibregl.setWorkerUrl(workerUrl);

/** How long the line takes to reach the newest pin. */
const GROW_MS = 450;
const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The first `n` stops as pins, and the way between them. `t` (0 to 1) is how far the last stretch has been drawn. */
function drawn(stops: LapseStop[], n: number, t: number): FeatureCollection {
  const features: Feature[] = [];
  for (let i = 0; i < n; i++) {
    const s = stops[i];
    const p = stops[i - 1];
    const k = i === n - 1 ? t : 1;
    if (p)
      features.push({
        type: "Feature",
        properties: { color: s.color },
        geometry: { type: "LineString", coordinates: [[p.lng, p.lat], [p.lng + (s.lng - p.lng) * k, p.lat + (s.lat - p.lat) * k]] },
      });
    if (k === 1 || !p) features.push({ type: "Feature", properties: { color: s.color, sight: s.sight, order: i }, geometry: { type: "Point", coordinates: [s.lng, s.lat] } });
  }
  return { type: "FeatureCollection", features };
}

/** The replay's map: pins land one after another and the camera keeps the current day in frame. */
export function LapseMap({ stops, shown, done, onReady }: { stops: LapseStop[]; /** How many stops have landed. */ shown: number; /** All of them, with the whole trip in frame. */ done: boolean; onReady: (ready: boolean) => void }) {
  const [theme] = useTheme();
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(0);

  useEffect(() => {
    if (!el.current) return;
    const dark = isDark(theme);
    const map = new maplibregl.Map({
      container: el.current,
      style: PROTOMAPS_KEY ? buildStyle(theme, "map") : `https://tiles.openfreemap.org/styles/${dark ? "dark" : "positron"}`,
      center: stops[0] ? [stops[0].lng, stops[0].lat] : [0, 20],
      zoom: 3,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.on("style.load", () => {
      map.addSource("lapse", { type: "geojson", data: drawn([], 0, 1) });
      const edge = dark ? "#0b0f0d" : "#ffffff";
      map.addLayer({ id: "lapse-way", type: "line", source: "lapse", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 2.5, "line-opacity": 0.6 } });
      map.addLayer({ id: "lapse-dots", type: "circle", source: "lapse", filter: ["all", ["==", ["geometry-type"], "Point"], ["!", ["get", "sight"]]], paint: { "circle-color": ["get", "color"], "circle-radius": 3, "circle-opacity": 0.75 } });
      map.addLayer({ id: "lapse-sights", type: "circle", source: "lapse", filter: ["all", ["==", ["geometry-type"], "Point"], ["get", "sight"]], layout: { "circle-sort-key": ["get", "order"] }, paint: { "circle-color": ["get", "color"], "circle-radius": 8, "circle-stroke-color": edge, "circle-stroke-width": 2.5 } });
      setReady((r) => r + 1);
      onReady(true);
    });
    return () => {
      onReady(false);
      map.remove();
      mapRef.current = null;
    };
    // The stops only set where the map opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  // Pins and line. Going one forward, the line grows to the new pin; a jump shows everything at once
  const was = useRef(0);
  useEffect(() => {
    const src = mapRef.current?.getSource("lapse") as maplibregl.GeoJSONSource | undefined;
    if (!ready || !src) return;
    const grow = shown === was.current + 1 && shown > 1 && stops[shown - 1].sight && !reducedMotion();
    was.current = shown;
    if (!grow) return void src.setData(drawn(stops, shown, 1));
    let raf = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      const x = Math.min(1, Math.max(0, now - t0) / GROW_MS);
      src.setData(drawn(stops, shown, x < 1 ? 1 - (1 - x) ** 3 : 1));
      if (x < 1) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [ready, stops, shown]);

  // The newest sight wears its name
  const cur = shown > 0 && !done ? stops[shown - 1] : undefined;
  const tag = cur?.sight ? cur : undefined;
  useEffect(() => {
    if (!ready || !mapRef.current || !tag) return;
    const node = document.createElement("div");
    node.className = "lapse-tag";
    node.textContent = tag.name.split("\n")[0];
    const m = new maplibregl.Marker({ element: node, anchor: "bottom", offset: [0, -14] }).setLngLat([tag.lng, tag.lat]).addTo(mapRef.current);
    return () => void m.remove();
  }, [ready, tag]);

  // Camera: the area being played, or the whole trip before the start and at the end
  const from = cur && stops.slice(0, shown).filter((s) => s.frame).pop();
  const frame = from?.frame;
  useEffect(() => {
    const map = mapRef.current;
    const pts = frame ? stops.filter((s) => s.frame === frame) : stops;
    if (!ready || !map || !pts.length) return;
    // Room for a name over a pin at the edge
    const side = Math.min(125, map.getContainer().clientWidth * 0.3);
    const b = new maplibregl.LngLatBounds();
    for (const s of pts) b.extend([s.lng, s.lat]);
    map.fitBounds(b, { padding: frame ? { top: 110, bottom: 50, left: side, right: side } : 60, maxZoom: 13.5, duration: reducedMotion() ? 0 : 1200 });
  }, [ready, stops, frame]);

  return <div ref={el} className="size-full" />;
}
