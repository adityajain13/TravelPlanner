import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { Feature, FeatureCollection } from "geojson";
import { buildStyle, PROTOMAPS_KEY } from "../../lib/mapStyle";
import { distanceKm } from "../../lib/geocode";
import { isDark, useTheme } from "../../lib/theme";
import { flyMs, growMs, smooth, type LapseStop } from "./route";

maplibregl.setWorkerUrl(workerUrl);

/** The longest a slow connection holds up the replay at each camera move. */
const TILES_MS = 5000;

const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** -1 is the whole trip. */
const inRegion = (stops: LapseStop[], region: number) => (region < 0 ? stops : stops.filter((s) => s.region === region));

function cameraFor(map: maplibregl.Map, pts: LapseStop[]) {
  const b = new maplibregl.LngLatBounds();
  for (const s of pts) b.extend([s.lng, s.lat]);
  return map.cameraForBounds(b, { padding: { top: 90, bottom: 60, left: 50, right: 50 }, maxZoom: 13.5 });
}

const NOTHING: FeatureCollection = { type: "FeatureCollection", features: [] };
const line = (s: LapseStop, coordinates: [number, number][]): Feature => ({ type: "Feature", properties: { kind: "way", color: s.color, guess: s.guess }, geometry: { type: "LineString", coordinates } });

/** The first `n` stops as pins, with the ways between them. */
function drawn(stops: LapseStop[], n: number): FeatureCollection {
  const features: Feature[] = [];
  for (let i = 0; i < n; i++) {
    const s = stops[i];
    if (s.path.length > 1) features.push(line(s, s.path));
    for (const d of s.dots) features.push({ type: "Feature", properties: { kind: "dot", color: d.color }, geometry: { type: "Point", coordinates: [d.lng, d.lat] } });
    features.push({ type: "Feature", properties: { kind: "pin", color: s.color, now: i === n - 1, order: i }, geometry: { type: "Point", coordinates: [s.lng, s.lat] } });
  }
  return { type: "FeatureCollection", features };
}

/** Gives the first part of a path, by distance (0 to 1). */
function partOf(path: [number, number][]): (t: number) => [number, number][] {
  const at = [0];
  for (let i = 1; i < path.length; i++) at.push(at[i - 1] + distanceKm(path[i - 1], path[i]));
  const total = at[at.length - 1] || 1;
  return (t) => {
    const d = t * total;
    let i = 1;
    while (i < path.length - 1 && at[i] < d) i++;
    const k = Math.min(1, (d - at[i - 1]) / (at[i] - at[i - 1] || 1));
    const [a, b] = [path[i - 1], path[i]];
    return [...path.slice(0, i), [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]];
  };
}

/** Fetches the map of every region up front, in order, so it's already here when the camera arrives. */
async function warm(map: maplibregl.Map, stops: LapseStop[], signal: AbortSignal) {
  const tiles = (map.getSource("protomaps") as maplibregl.VectorTileSource | undefined)?.tiles?.[0];
  if (!tiles || !navigator.onLine) return;
  const { clientWidth: W, clientHeight: H } = map.getContainer();
  const urls = new Set<string>();
  const regions = [...new Set(stops.map((s) => s.region))];
  // Each region, and the wider view the camera rises to on its way to the next
  const views = regions.flatMap((r, i) => [inRegion(stops, r), ...(i + 1 < regions.length ? [[...inRegion(stops, r), ...inRegion(stops, regions[i + 1])]] : [])]);
  for (const pts of views) {
    const cam = cameraFor(map, pts);
    if (!cam?.center || cam.zoom == null) continue;
    const c = maplibregl.LngLat.convert(cam.center);
    const z = Math.max(0, Math.min(15, Math.floor(cam.zoom)));
    const n = 2 ** z;
    const px = 512 * 2 ** (cam.zoom - z); // a tile's size on screen
    const m = maplibregl.MercatorCoordinate.fromLngLat(c);
    for (let x = Math.floor(m.x * n - W / 2 / px); x <= m.x * n + W / 2 / px; x++)
      for (let y = Math.floor(m.y * n - H / 2 / px); y <= m.y * n + H / 2 / px; y++)
        if (y >= 0 && y < n) urls.add(tiles.replace("{z}", String(z)).replace("{x}", String(((x % n) + n) % n)).replace("{y}", String(y)));
  }
  const queue = [...urls].slice(0, 300);
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let u = queue.shift(); u && !signal.aborted; u = queue.shift()) await fetch(u, { signal }).then((r) => r.arrayBuffer()).catch(() => undefined);
    }),
  );
}

/**
 * The replay's map. It shows the first `shown` stops and frames `region`, and says so through `onSettled` once the
 * camera is still and the map under it has loaded: nothing lands on a moving or half-drawn map.
 */
export function LapseMap({ stops, shown, aim, region, onSettled }: { stops: LapseStop[]; shown: number; /** The stop the camera is on or on its way to. */ aim: number; /** -1: the whole trip. */ region: number; onSettled: (region: number | null) => void }) {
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
      zoom: 4,
      attributionControl: { compact: true },
      // Tiles appear quickly instead of fading in after the pins
      fadeDuration: 100,
    });
    mapRef.current = map;
    const warming = new AbortController();
    map.on("style.load", () => {
      const point = (kind: string): maplibregl.FilterSpecification => ["==", ["get", "kind"], kind];
      // What's there, and apart from it the one line being drawn: redrawing only that keeps it smooth on a phone
      map.addSource("lapse", { type: "geojson", data: NOTHING });
      map.addSource("lapse-live", { type: "geojson", data: NOTHING });
      map.addLayer({ id: "lapse-dots", type: "circle", source: "lapse", filter: point("dot"), paint: { "circle-color": ["get", "color"], "circle-radius": 2.5, "circle-opacity": 0.45 } });
      const way = (id: string, source: string) =>
        map.addLayer({ id, type: "line", source, filter: point("way"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 2.5, "line-opacity": ["case", ["get", "guess"], 0.4, 0.75] } });
      way("lapse-way", "lapse");
      way("lapse-way-live", "lapse-live");
      map.addLayer({
        id: "lapse-pins",
        type: "circle",
        source: "lapse",
        filter: point("pin"),
        layout: { "circle-sort-key": ["get", "order"] },
        paint: { "circle-color": ["get", "color"], "circle-radius": ["case", ["get", "now"], 9, 5.5], "circle-stroke-color": dark ? "#0b0f0d" : "#ffffff", "circle-stroke-width": 2 },
      });
      setReady((r) => r + 1);
    });
    map.once("idle", () => void warm(map, stops, warming.signal));
    return () => {
      warming.abort();
      onSettled(null);
      map.remove();
      mapRef.current = null;
    };
    // The stops only set where the map opens and what's fetched ahead
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  // Camera
  const placed = useRef(0); // the `ready` the camera was last put in place for
  useEffect(() => {
    const map = mapRef.current;
    const pts = inRegion(stops, region);
    if (!ready || !map || !pts.length) return;
    let on = true;
    void (async () => {
      const cam = cameraFor(map, pts);
      if (cam) {
        const jump = placed.current !== ready || reducedMotion();
        placed.current = ready;
        if (jump) map.jumpTo(cam);
        else {
          const c = maplibregl.LngLat.convert(cam.center!);
          const here = map.getCenter();
          const ms = flyMs(distanceKm([here.lng, here.lat], [c.lng, c.lat]));
          map.flyTo({ ...cam, duration: ms, easing: smooth });
          await wait(ms + 50);
        }
      }
      for (let t = 0; on && t < (navigator.onLine ? TILES_MS : 300) && !(map.areTilesLoaded() && !map.isMoving()); t += 100) await wait(100);
      if (on) onSettled(region);
    })();
    return () => {
      on = false;
    };
  }, [ready, stops, region, onSettled]);

  // One stop forward draws the way there, then drops the pin. On the way to another region the line draws while the
  // camera travels along, and the pin waits for it to arrive. A jump shows everything at once
  const was = useRef(0);
  const drawnFor = useRef(-1);
  const [landed, setLanded] = useState(0);
  useEffect(() => {
    const map = mapRef.current;
    const src = map?.getSource("lapse") as maplibregl.GeoJSONSource | undefined;
    const live = map?.getSource("lapse-live") as maplibregl.GeoJSONSource | undefined;
    if (!ready || !src || !live) return;
    const land = () => {
      was.current = shown;
      src.setData(drawn(stops, shown));
      live.setData(NOTHING);
      setLanded(shown);
    };
    const leaving = aim === shown && shown > 0 && aim < stops.length && stops[aim].region !== stops[shown - 1].region;
    const next = leaving ? aim : shown - 1;
    const s = stops[next];
    if (reducedMotion() || !s || s.path.length < 2 || (!leaving && (shown !== was.current + 1 || drawnFor.current === next))) {
      if (shown !== was.current || !leaving) land();
      return;
    }
    if (leaving) drawnFor.current = next;
    const part = partOf(s.path);
    const p = stops[next - 1];
    const ms = leaving ? flyMs(distanceKm([p.lng, p.lat], [s.lng, s.lat])) : growMs(s);
    let raf = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      const x = Math.min(1, Math.max(0, now - t0) / ms);
      if (x >= 1 && !leaving) return land();
      live.setData({ type: "FeatureCollection", features: [line(s, x < 1 ? part(smooth(x)) : s.path)] });
      if (x < 1) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [ready, stops, shown, aim]);

  // The newest pin wears its name. Near an edge the name hangs inwards, so it's never cut off
  const tag = region >= 0 && landed === shown && shown > 0 ? stops[shown - 1] : undefined;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !tag) return;
    const node = document.createElement("div");
    node.className = "lapse-tag";
    node.textContent = tag.name.split("\n")[0];
    const x = map.project([tag.lng, tag.lat]).x / map.getContainer().clientWidth;
    const anchor = x < 0.33 ? "bottom-left" : x > 0.67 ? "bottom-right" : "bottom";
    const m = new maplibregl.Marker({ element: node, anchor, offset: [anchor === "bottom" ? 0 : anchor === "bottom-left" ? -14 : 14, -14] }).setLngLat([tag.lng, tag.lat]).addTo(map);
    return () => void m.remove();
  }, [ready, tag]);

  return <div ref={el} className="size-full" />;
}
