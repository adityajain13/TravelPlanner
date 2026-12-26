import { useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { PROTOMAPS_KEY } from "../../lib/mapStyle";
import { isDark, useTheme } from "../../lib/theme";
import { addLayers, ICONS, lapseStyle, layWay, loadTiles, restMs, roadsFor, showStops, TAG_MS, uncover, wayTo } from "./scene";
import { GettingReady } from "./GettingReady";
import type { LapseStop } from "./route";
import { opening, OVERSCAN, planShots, stopCamera, tilesFor, wholeTrip, type Camera, type Shot } from "./shots";

/** While the map is still drawing what just came into view, the replay eases down to this share of its speed. */
const WAITING = 0.12;
const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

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

  const roads = useMemo(() => roadsFor(stops), [stops]);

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
      // The last bit of the bar is the map drawing itself
      const all = PROTOMAPS_KEY && navigator.onLine ? loadTiles(ids, ac.signal, setProgress) : undefined;
      if (all) await Promise.race([all, new Promise<void>((r) => (skip.current = r))]);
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
      addLayers(map, dark);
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
    showStops(map, stops, n, roads);
    head.current?.remove();
    head.current = null;
    if (!arrived) {
      clock.current = { at, ms: 0, rest: at ? restMs(stops[at - 1]) : 600 };
      const cam: Camera = at > 0 && at <= stops.length ? stopCamera(stops[at - 1]) : (at ? wholeTrip : opening)(stops, size!.W - OVERSCAN * 2, size!.H - OVERSCAN * 2);
      map.jumpTo(cam);
    }
    // The next way, laid down out of sight; the one just travelled is part of the drawing by now
    const swap = setTimeout(
      () => layWay(map, at > 0 && at < stops.length ? wayTo(stops, at) : null),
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
          const color = s.color;
          uncover(map, color, shot.progress(t));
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
