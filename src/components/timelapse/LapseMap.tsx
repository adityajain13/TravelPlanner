import { useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { Feature, FeatureCollection } from "geojson";
import { buildStyle, PROTOMAPS_KEY } from "../../lib/mapStyle";
import { isDark, useTheme } from "../../lib/theme";
import type { LapseStop } from "./route";
import { planShots, stopCamera, TILE_ZOOM, tilesFor, wholeTrip, type Camera, type Shot } from "./shots";

maplibregl.setWorkerUrl(workerUrl);

/** How long the replay rests on a stop: time to read its name. */
const REST_MS = 1500;
/** The map is drawn this much past the screen's edges (px), so what comes into view is already there. */
const OVERSCAN = 120;

const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/* ---- The replay's own tiles: all fetched before it starts, then handed to the map from memory ---- */

const store = new Map<string, ArrayBuffer>();
let template: Promise<string | null> | undefined;
/** The basemap's tile address. Asked once; a failure is asked again next time. */
const tileUrl = () =>
  (template ??= fetch(`https://api.protomaps.com/tiles/v4.json?key=${PROTOMAPS_KEY ?? ""}`)
    .then((r) => r.json() as Promise<{ tiles?: string[] }>)
    .then((j) => j.tiles?.[0] ?? null)
    .catch(() => ((template = undefined), null)));

async function tile(id: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const had = store.get(id);
  if (had) return had;
  const url = await tileUrl();
  if (!url) return new ArrayBuffer(0);
  const [z, x, y] = id.split("/");
  const r = await fetch(url.replace("{z}", z).replace("{x}", x).replace("{y}", y), { signal });
  // No tile there (open sea) is an answer too
  const data = r.status === 204 || r.status === 404 ? new ArrayBuffer(0) : r.ok ? await r.arrayBuffer() : null;
  if (!data) throw new Error(`Tile ${r.status}`);
  store.set(id, data);
  return data;
}
maplibregl.addProtocol("lapse", async ({ url }) => ({ data: (await tile(url.replace("lapse://", ""))).slice(0) }));

function lapseStyle(theme: Parameters<typeof buildStyle>[0]): maplibregl.StyleSpecification {
  const style = buildStyle(theme, "map");
  const base = style.sources.protomaps as maplibregl.VectorSourceSpecification;
  return { ...style, sources: { ...style.sources, protomaps: { type: "vector", tiles: ["lapse://{z}/{x}/{y}"], maxzoom: TILE_ZOOM, attribution: base.attribution } } };
}

/* ---- What's drawn ---- */

const NOTHING: FeatureCollection = { type: "FeatureCollection", features: [] };
const wayOf = (stops: LapseStop[], i: number): [number, number][] => [[stops[i - 1].lng, stops[i - 1].lat], ...stops[i].path, [stops[i].lng, stops[i].lat]];
const wayTo = (stops: LapseStop[], i: number): Feature => ({ type: "Feature", properties: { kind: "way", color: stops[i].color, guess: stops[i].guess }, geometry: { type: "LineString", coordinates: wayOf(stops, i) } });

/** The first `n` stops as pins, with the ways between them. */
function drawn(stops: LapseStop[], n: number): FeatureCollection {
  const features: Feature[] = [];
  for (let i = 0; i < n; i++) {
    const s = stops[i];
    if (i) features.push(wayTo(stops, i));
    for (const d of s.dots) features.push({ type: "Feature", properties: { kind: "dot", color: d.color }, geometry: { type: "Point", coordinates: [d.lng, d.lat] } });
    features.push({ type: "Feature", properties: { kind: "pin", color: s.color, now: i === n - 1, order: i }, geometry: { type: "Point", coordinates: [s.lng, s.lat] } });
  }
  return { type: "FeatureCollection", features };
}

interface Props {
  stops: LapseStop[];
  /** Stops that have landed; one more than there are is the end, over the whole trip. */
  at: number;
  playing: boolean;
  speed: number;
  onAt: (n: number) => void;
  /** Touching the map stops the replay, so you can look around. */
  onPause: () => void;
  /** Every tile is in and the map is drawn. */
  onLoaded: (loaded: boolean) => void;
}

/** The replay: a dot travels the route with the camera on it, and a pin lands at each stop. */
export function LapseMap({ stops, at, playing, speed, onAt, onPause, onLoaded }: Props) {
  const [theme] = useTheme();
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [size, setSize] = useState<{ W: number; H: number } | null>(null);
  const [ready, setReady] = useState(0);
  const [progress, setProgress] = useState(0);
  const [slow, setSlow] = useState(false);
  const skip = useRef<() => void>(() => undefined);
  const calls = useRef({ onAt, onPause, onLoaded });
  calls.current = { onAt, onPause, onLoaded };

  // Planned for the screen as it is when the replay opens (turning the phone replans it)
  useEffect(() => {
    const box = el.current;
    if (!box) return;
    const read = () => box.clientWidth && setSize((s) => (s?.W === box.clientWidth && Math.abs(s.H - box.clientHeight) < 80 ? s : { W: box.clientWidth, H: box.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  const shots = useMemo<Shot[]>(() => (size ? planShots(stops, size.W - OVERSCAN * 2, size.H - OVERSCAN * 2) : []), [stops, size]);

  // Load: every tile of every shot first, then the map itself
  useEffect(() => {
    if (!el.current || !size || !shots.length) return;
    const dark = isDark(theme);
    const ac = new AbortController();
    let map: maplibregl.Map | undefined;
    setProgress(0);
    setSlow(false);
    const slowly = setTimeout(() => setSlow(true), 12_000);

    const load = async () => {
      const ids = tilesFor(shots, size.W, size.H);
      let done = 0;
      const queue = [...ids];
      const one = async (id: string) => {
        for (let tries = 0; tries < 2 && !ac.signal.aborted; tries++)
          try {
            return void (await tile(id, ac.signal));
          } catch {
            /* once more, then without it */
          }
      };
      const all = Promise.all(
        Array.from({ length: 10 }, async () => {
          for (let id = queue.shift(); id && !ac.signal.aborted; id = queue.shift()) {
            await one(id);
            done++;
            // The last bit of the bar is the map drawing itself
            if (!ac.signal.aborted) setProgress(done / ids.length);
          }
        }),
      );
      if (PROTOMAPS_KEY && navigator.onLine) await Promise.race([all, new Promise<void>((r) => (skip.current = r))]);
      if (ac.signal.aborted || !el.current) return;

      map = new maplibregl.Map({
        container: el.current,
        style: PROTOMAPS_KEY ? lapseStyle(theme) : `https://tiles.openfreemap.org/styles/${dark ? "dark" : "positron"}`,
        ...wholeTrip(stops, size.W - OVERSCAN * 2, size.H - OVERSCAN * 2),
        attributionControl: false,
        fadeDuration: 0,
        maxTileCacheSize: 300,
        dragRotate: false,
        pitchWithRotate: false,
      });
      mapRef.current = map;
      map.getCanvas().addEventListener("pointerdown", () => calls.current.onPause());
      map.getCanvas().addEventListener("wheel", () => calls.current.onPause(), { passive: true });
      await new Promise<void>((r) => map!.once("style.load", () => r()));
      const kind = (k: string): maplibregl.FilterSpecification => ["==", ["get", "kind"], k];
      const round: maplibregl.LineLayerSpecification["layout"] = { "line-cap": "round", "line-join": "round" };
      map.addSource("lapse", { type: "geojson", data: NOTHING });
      // The way being travelled is drawn whole and uncovered along its length, which keeps up with every frame
      map.addSource("lapse-live", { type: "geojson", data: NOTHING, lineMetrics: true });
      map.addLayer({ id: "lapse-dots", type: "circle", source: "lapse", filter: kind("dot"), paint: { "circle-color": ["get", "color"], "circle-radius": 3, "circle-opacity": 0.5 } });
      map.addLayer({ id: "lapse-way", type: "line", source: "lapse", filter: kind("way"), layout: round, paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": ["case", ["get", "guess"], 0.4, 0.75] } });
      map.addLayer({ id: "lapse-live", type: "line", source: "lapse-live", layout: round, paint: { "line-width": 3.5, "line-color": "rgba(0,0,0,0)" } });
      map.addLayer({
        id: "lapse-pins",
        type: "circle",
        source: "lapse",
        filter: kind("pin"),
        layout: { "circle-sort-key": ["get", "order"] },
        paint: { "circle-color": ["get", "color"], "circle-radius": ["case", ["get", "now"], 10, 6.5], "circle-stroke-color": dark ? "#0b0f0d" : "#ffffff", "circle-stroke-width": 2.5 },
      });
      // Fonts and labels too, though they can't hold it up for long
      await Promise.race([new Promise<void>((r) => map!.once("idle", () => r())), new Promise<void>((r) => setTimeout(r, 4000))]);
      if (ac.signal.aborted) return;
      setReady((r) => r + 1);
      calls.current.onLoaded(true);
    };
    void load();
    return () => {
      ac.abort();
      clearTimeout(slowly);
      calls.current.onLoaded(false);
      setReady(0);
      map?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, shots]);

  // The traveller: the dot at the head of the line
  const head = useRef<maplibregl.Marker | null>(null);
  const tag = useRef<maplibregl.Marker | null>(null);
  /** Where the replay is: on its way to stop `at` for `ms`, after resting for `rest`. */
  const clock = useRef({ at: -1, ms: 0, rest: 0 });

  // Everything that belongs to having landed on stop `at`
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const n = Math.min(at, stops.length);
    const arrived = clock.current.at === at; // by itself, just now; otherwise the slider or a restart
    (map.getSource("lapse") as maplibregl.GeoJSONSource).setData(drawn(stops, n));
    head.current?.remove();
    head.current = null;
    if (!arrived) {
      clock.current = { at, ms: 0, rest: at ? REST_MS : 600 };
      const cam: Camera = at > 0 && at <= stops.length ? stopCamera(stops[at - 1]) : wholeTrip(stops, size!.W - OVERSCAN * 2, size!.H - OVERSCAN * 2);
      map.jumpTo(cam);
    }
    // The next way, laid down out of sight; the one just travelled is part of the drawing by now
    const live = map.getSource("lapse-live") as maplibregl.GeoJSONSource;
    const swap = setTimeout(
      () => {
        map.setPaintProperty("lapse-live", "line-gradient", undefined);
        map.setPaintProperty("lapse-live", "line-color", "rgba(0,0,0,0)");
        live.setData(at > 0 && at < stops.length ? { type: "FeatureCollection", features: [wayTo(stops, at)] } : NOTHING);
      },
      arrived ? 350 : 0,
    );
    if (n && at <= stops.length) {
      const node = document.createElement("div");
      node.className = "lapse-tag";
      node.textContent = stops[n - 1].name.split("\n")[0];
      tag.current = new maplibregl.Marker({ element: node, anchor: "bottom", offset: [0, -16] }).setLngLat([stops[n - 1].lng, stops[n - 1].lat]).addTo(map);
    }
    return () => {
      clearTimeout(swap);
      tag.current?.remove();
      tag.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, stops, at]);

  // One clock drives the camera, the line and the dot together
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !playing || at > stops.length) return;
    let raf = 0;
    let last = performance.now();
    const shot = shots[at];
    const s = stops[at];
    const frame = (now: number) => {
      // A hiccup slows the replay down instead of skipping ahead
      let dt = Math.min(50, now - last) * speed;
      last = now;
      const c = clock.current;
      if (c.rest > 0) {
        const used = Math.min(c.rest, dt);
        c.rest -= used;
        dt -= used;
      }
      if (c.rest <= 0) {
        if (!c.ms) tag.current?.remove();
        c.ms = reducedMotion() ? shot.ms : Math.min(shot.ms, c.ms + dt);
        const t = c.ms / shot.ms;
        map.jumpTo(shot.camera(t));
        if (shot.progress && shot.head && s) {
          const p = shot.progress(t);
          const color = s.color;
          map.setPaintProperty("lapse-live", "line-gradient", p >= 1 ? ["interpolate", ["linear"], ["line-progress"], 0, color, 1, color] : ["step", ["line-progress"], color, Math.max(1e-6, p), "rgba(0,0,0,0)"]);
          if (!head.current) {
            const node = document.createElement("div");
            node.className = "lapse-head";
            node.style.setProperty("--c", color);
            head.current = new maplibregl.Marker({ element: node }).setLngLat(shot.head(t)).addTo(map);
          } else head.current.setLngLat(shot.head(t));
        }
        if (t >= 1) {
          clock.current = { at: at + 1, ms: 0, rest: REST_MS };
          return calls.current.onAt(at + 1);
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [ready, stops, shots, at, playing, speed]);

  const pct = Math.round(progress * 100);
  return (
    <div className="relative size-full overflow-hidden">
      <div className="absolute" style={{ inset: -OVERSCAN }}>
        <div ref={el} className="size-full" />
      </div>
      <p className="absolute right-2 bottom-1.5 text-[10px] text-muted">
        <a href="https://protomaps.com">Protomaps</a> <a href="https://openstreetmap.org/copyright">© OpenStreetMap</a>
      </p>
      {!ready && (
        <div className="absolute inset-0 grid place-items-center bg-bg" role="status">
          <div className="w-56 text-center">
            <p className="text-[15px] font-semibold">Getting your trip ready</p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-2 text-[13px] text-muted tabular-nums">Loading the map · {pct}%</p>
            {slow && progress < 1 && (
              <button onClick={() => skip.current()} className="mt-4 rounded-full border border-line px-4 py-2 text-[13px] font-semibold hover:text-accent">
                Start anyway
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
