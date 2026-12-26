import { useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { Feature, FeatureCollection } from "geojson";
import { buildStyle, PROTOMAPS_KEY } from "../../lib/mapStyle";
import { isDark, useTheme } from "../../lib/theme";
import { addStripes, stripeId } from "../../lib/stripes";
import { roadsOf, type Stretch } from "./roads";
import { GettingReady } from "./GettingReady";
import type { LapseStop, StopType } from "./route";
import { opening, OVERSCAN, planShots, stopCamera, TILE_ZOOM, tilesFor, unwrap, wholeTrip, type Camera, type Shot } from "./shots";

maplibregl.setWorkerUrl(workerUrl);

/** How long the replay rests on a stop: a moment for a konbini, time to look for a sight. */
const restMs = (s: LapseStop | undefined) => (s?.type === "sight" ? 1600 : s?.type === "bed" || s?.type === "flight" ? 900 : 500);
/** While the map is still drawing what just came into view, the replay eases down to this share of its speed. */
const WAITING = 0.12;
/** A name stays up a little into the next ride. */
const TAG_MS = 800;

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
const wayOf = (stops: LapseStop[], i: number): [number, number][] => unwrap([[stops[i - 1].lng, stops[i - 1].lat], ...stops[i].path, [stops[i].lng, stops[i].lat]]);
const wayTo = (stops: LapseStop[], i: number): Feature => ({ type: "Feature", properties: { kind: "way", color: stops[i].color, guess: stops[i].guess }, geometry: { type: "LineString", coordinates: wayOf(stops, i) } });

/** The first `n` stops as pins, with the ways between them: `roads`, and straight guesses as they are. */
function drawn(stops: LapseStop[], n: number, roads: Stretch[]): FeatureCollection {
  const features: Feature[] = roads.map(({ coords, colors }) => ({
    type: "Feature",
    properties: colors.includes("|") ? { kind: "shared", pattern: stripeId(colors) } : { kind: "way", color: colors, guess: false },
    geometry: { type: "LineString", coordinates: coords },
  }));
  for (let i = 0; i < n; i++) {
    const s = stops[i];
    if (i && s.guess) features.push(wayTo(stops, i));
    for (const d of s.dots) features.push({ type: "Feature", properties: { kind: "dot", color: d.color }, geometry: { type: "Point", coordinates: [d.lng, d.lat] } });
    features.push({ type: "Feature", properties: { kind: "pin", color: s.color, size: (s.type === "sight" ? 7 : 4.5) + (i === n - 1 ? 3 : 0), order: s.type === "sight" ? i + 1000 : i }, geometry: { type: "Point", coordinates: [s.lng, s.lat] } });
  }
  return { type: "FeatureCollection", features };
}

const ICONS: Record<StopType, string> = {
  sight: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  food: "M7 3v7a2.5 2.5 0 0 1-5 0V3M4.5 12.5V21M17 21v-7h-3V7c0-2.5 1.5-4 3-4z",
  shop: "M5 8h14l1 13H4zM8.5 8V6.5a3.5 3.5 0 0 1 7 0V8",
  bed: "M3 19v-13M3 16h18v3M21 16v-3a3 3 0 0 0-3-3h-8v6M6.5 12.5h.01",
  flight: "M10.5 9V4.5a1.5 1.5 0 0 1 3 0V9l7.5 5v2l-7.5-2.3V18l2 1.5V21L12 20l-3.5 1v-1.5l2-1.5v-4.3L3 16v-2z",
  transit: "M6 4h12v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM6 11h12M9 14h.01M15 14h.01M8.5 17L6.5 21M15.5 17l2 4",
};
function tagFor(s: LapseStop): HTMLElement {
  const node = document.createElement("div");
  node.className = s.type === "sight" ? "lapse-tag" : "lapse-tag lapse-tag-small";
  node.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[s.type]}"/></svg><span></span>`;
  node.lastElementChild!.textContent = s.name.split("\n")[0];
  return node;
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

  const roads = useMemo(() => roadsOf(stops.map((s, i) => (i && !s.guess ? { coords: wayOf(stops, i), color: s.color } : null))), [stops]);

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
        ...opening(stops, size.W - OVERSCAN * 2, size.H - OVERSCAN * 2),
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
      // Road more than one day has been on by now: candy-striped in their colours, as on the trip map
      map.addLayer({ id: "lapse-shared", type: "line", source: "lapse", filter: kind("shared"), layout: { "line-cap": "butt", "line-join": "round" }, paint: { "line-pattern": ["get", "pattern"], "line-width": 4, "line-opacity": 0.95 } });
      map.addLayer({ id: "lapse-live", type: "line", source: "lapse-live", layout: round, paint: { "line-width": 3.5, "line-color": "rgba(0,0,0,0)" } });
      map.addLayer({
        id: "lapse-pins",
        type: "circle",
        source: "lapse",
        filter: kind("pin"),
        layout: { "circle-sort-key": ["get", "order"] },
        paint: { "circle-color": ["get", "color"], "circle-radius": ["get", "size"], "circle-stroke-color": dark ? "#0b0f0d" : "#ffffff", "circle-stroke-width": 2.5 },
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
    const now = roads(n);
    for (const r of now) if (r.colors.includes("|")) addStripes(map, stripeId(r.colors));
    (map.getSource("lapse") as maplibregl.GeoJSONSource).setData(drawn(stops, n, now));
    head.current?.remove();
    head.current = null;
    if (!arrived) {
      clock.current = { at, ms: 0, rest: at ? restMs(stops[at - 1]) : 600 };
      const cam: Camera = at > 0 && at <= stops.length ? stopCamera(stops[at - 1]) : (at ? wholeTrip : opening)(stops, size!.W - OVERSCAN * 2, size!.H - OVERSCAN * 2);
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
      arrived ? 250 / speed : 0,
    );
    if (n && at <= stops.length) {
      tag.current = new maplibregl.Marker({ element: tagFor(stops[n - 1]), anchor: "bottom", offset: [0, -16] }).setLngLat([stops[n - 1].lng, stops[n - 1].lat]).addTo(map);
    }
    return () => {
      clearTimeout(swap);
      tag.current?.remove();
      tag.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, stops, at]);

  /** 1 at full speed; lower while the map catches up. */
  const ease = useRef(1);
  /** How long the map has been catching up (ms). */
  const behind = useRef(0);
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
      const real = Math.min(50, now - last);
      last = now;
      const keepingUp = !map.getSource("protomaps") || map.isSourceLoaded("protomaps");
      // A tile or two popping in is normal and not worth a change of pace; falling behind is
      behind.current = keepingUp ? 0 : behind.current + real;
      ease.current = behind.current < 150 ? Math.min(1, ease.current + real / 500) : Math.max(WAITING, ease.current - real / 300);
      let dt = real * speed * ease.current;
      const c = clock.current;
      if (c.rest > 0) {
        const used = Math.min(c.rest, dt);
        c.rest -= used;
        dt -= used;
      }
      if (c.rest <= 0) {
        c.ms = reducedMotion() ? shot.ms : Math.min(shot.ms, c.ms + dt);
        const t = c.ms / shot.ms;
        if (c.ms > Math.min(TAG_MS, shot.ms * 0.6)) tag.current?.remove();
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
          clock.current = { at: at + 1, ms: 0, rest: restMs(stops[at]) };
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
        <GettingReady pct={pct}>
          {slow && progress < 1 && (
            <button onClick={() => skip.current()} className="mt-4 rounded-full border border-line px-4 py-2 text-[13px] font-semibold hover:text-accent">
              Start anyway
            </button>
          )}
        </GettingReady>
      )}
    </div>
  );
}
