import * as maplibregl from "maplibre-gl";
import { PROTOMAPS_KEY } from "../../lib/mapStyle";
import { nativeVideo } from "../../lib/native";
import { isDark, type Theme } from "../../lib/theme";
import type { LapseStop } from "./route";
import { opening, planShots, tilesFor } from "./shots";
import { openSink, type Sink, type VideoResult } from "./sinks";
import { addLayers, ICONS, lapseStyle, layWay, loadTiles, restMs, roadsFor, showStops, TAG_MS, uncover, wayTo } from "./scene";

/*
 * The replay as an MP4, made on the device. It isn't a recording: every frame is drawn in full, however long that
 * takes, so the video is smooth even when the phone isn't.
 */

type Pt = [number, number];
export type Shape = "tall" | "wide";
export type Quality = "720p" | "1080p";
export type { VideoResult };
/** Laid out like a phone or laptop screen, then drawn larger. */
const SIZE: Record<Shape, [number, number]> = { tall: [432, 768], wide: [960, 540] };
/** Every side is a multiple of 16: many phones' encoders take nothing else, so 1080 becomes 1088. */
const PIXELS: Record<Quality, { long: number; short: number; bitrate: number }> = {
  "720p": { long: 1280, short: 720, bitrate: 3_000_000 },
  "1080p": { long: 1920, short: 1088, bitrate: 6_000_000 },
};
/** Both divide evenly into what screens show, so movement stays even. (24 didn't, and stuttered.) */
export type Fps = 30 | 60;
/** Twice the pictures, but they're more alike: not twice the size. */
const bitrateFor = (q: Quality, fps: Fps) => PIXELS[q].bitrate * (fps === 60 ? 1.5 : 1);
/** Starts with a breath, ends on the whole trip. */
const START_MS = 600;
const END_S = 3;

export const canMakeVideo = () => (!!nativeVideo() || typeof VideoEncoder !== "undefined") && !!PROTOMAPS_KEY;

/** How long the replay takes at 1×, without the ending (ms). */
export function replayMs(stops: LapseStop[], shape: Shape): number {
  const shots = planShots(stops, ...SIZE[shape]);
  return shots.reduce((s, x) => s + x.ms, 0) + stops.reduce((s, x) => s + restMs(x), 0) + START_MS;
}
export const videoSeconds = (ms: number, speed: number) => ms / 1000 / speed + END_S;
export const videoMegabytes = (seconds: number, quality: Quality, fps: Fps) => (seconds * bitrateFor(quality, fps)) / 8e6;

export interface VideoOptions {
  stops: LapseStop[];
  shape: Shape;
  speed: number;
  quality: Quality;
  fps: Fps;
  theme: Theme;
  title: string;
  /** The two lines under the map when `n` stops have landed (one more than there are is the end). */
  caption: (n: number) => [string, string];
  signal: AbortSignal;
  /** 0 to 1; `loading` while the map is still being fetched. */
  onProgress: (share: number, loading: boolean) => void;
}

/** Lets everything else have a turn. Timers are slowed down in a page that's off screen; messages aren't. */
const turn = () =>
  new Promise<void>((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => (ch.port1.close(), resolve());
    ch.port2.postMessage(0);
  });
const TOO_LONG_MS = 4000;

export async function makeVideo({ stops, shape, speed, quality, fps, theme, title, caption, signal, onProgress }: VideoOptions): Promise<VideoResult> {
  const [W, H] = SIZE[shape];
  const { long, short } = PIXELS[quality];
  const bitrate = bitrateFor(quality, fps);
  const scale = long / Math.max(W, H);
  const shots = planShots(stops, W, H);

  const box = document.createElement("div");
  box.style.cssText = `position:fixed;left:-10000px;top:0;width:${W}px;height:${H}px;pointer-events:none`;
  document.body.appendChild(box);
  // In a browser a phone that goes to sleep stops drawing; the app carries on
  const lock = nativeVideo() ? undefined : await navigator.wakeLock?.request("screen").catch(() => undefined);
  let map: maplibregl.Map | undefined;
  let sink: Sink | null = null;
  try {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = W < H ? [short, long] : [long, short];
    // First of all, so the Android app keeps this going from the start, wherever you are
    const name = `${title.replace(/[^\p{L}\p{N}]+/gu, " ").trim() || "Trip"} time-lapse.mp4`;
    const out = (sink = await openSink(canvas, name, { width: canvas.width, height: canvas.height, fps, bitrate }));
    if (!out) throw new Error("no encoder");

    await loadTiles(tilesFor(shots, W, H), signal, (p) => onProgress(p, true));
    await document.fonts?.ready;
    signal.throwIfAborted();

    const style = lapseStyle(theme);
    map = new maplibregl.Map({
      container: box,
      style: { ...style, transition: { duration: 0, delay: 0 } },
      ...opening(stops, W, H),
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
      maxTileCacheSize: 300,
      pixelRatio: scale,
    });
    const m = map;
    await new Promise<void>((r) => m.once("style.load", () => r()));
    addLayers(m, isDark(theme));
    const roads = roadsFor(stops);

    const g = canvas.getContext("2d", { alpha: false })!;
    const look = overlay(g, W, H, title);

    // A phone can take the graphics away while the app is off screen. The map puts itself back when they return
    let lost = false;
    m.on("webglcontextlost", () => (lost = true));
    m.on("webglcontextrestored", () => (lost = false));
    const inView = () => !lost && m.areTilesLoaded() && m.isSourceLoaded("lapse") && m.isSourceLoaded("lapse-live");
    /** Draws the map with everything in view on it. */
    const settle = async () => {
      let since = performance.now();
      for (;;) {
        if (!lost) m.redraw();
        if (inView()) return;
        while (!inView()) {
          await turn();
          signal.throwIfAborted();
          // Never stuck on one tile; without graphics there's nothing to draw, so that is waited out
          if (lost) since = performance.now();
          else if (performance.now() - since > TOO_LONG_MS) return;
        }
      }
    };

    const total = Math.round((replayMs(stops, shape) / 1000 / speed + END_S) * fps);
    const step = (1000 / fps) * speed;
    let at = 0;
    let ms = 0;
    let rest = START_MS;
    let shown = -1;
    let drawn = "";
    for (let f = 0; f < total; f++) {
      signal.throwIfAborted();
      if (f) {
        // Several short hops can fit in one frame of a fast video
        let dt = step;
        while (dt > 0 && at <= stops.length) {
          if (rest > 0) {
            const used = Math.min(rest, dt);
            rest -= used;
            dt -= used;
          } else {
            const used = Math.min(shots[at].ms - ms, dt);
            ms += used;
            dt -= used;
            if (ms >= shots[at].ms - 1e-6) {
              rest = restMs(stops[at]);
              at++;
              ms = 0;
            }
          }
        }
      }
      // Standing still at a stop: the same picture again, which costs next to nothing
      const now = `${at}|${at > stops.length ? 0 : ms}`;
      if (now === drawn) {
        await out.add(true);
        if (f % 24 === 0) {
          onProgress(f / total, false);
          await turn();
          signal.throwIfAborted();
        }
        continue;
      }
      drawn = now;
      if (shown !== at) {
        shown = at;
        showStops(m, stops, Math.min(at, stops.length), roads);
        layWay(m, at > 0 && at < stops.length ? wayTo(stops, at) : null);
      }
      const shot = shots[Math.min(at, stops.length)];
      const t = at > stops.length ? 1 : ms / shot.ms;
      m.jumpTo(shot.camera(t));
      const riding = ms > 0 && at > 0 && at < stops.length;
      if (riding) uncover(m, stops[at].color, shot.progress!(t));
      await settle();

      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(m.getCanvas(), 0, 0, canvas.width, canvas.height);
      g.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
      const place = (p: Pt) => {
        // The copy of the world that's in view
        const q = m.project([p[0] + 360 * Math.round((m.getCenter().lng - p[0]) / 360), p[1]]);
        return [q.x, q.y] as const;
      };
      const here = at > 0 && at <= stops.length ? stops[at - 1] : undefined;
      if (riding) look.head(place(shot.head!(t)), stops[at].color);
      if (here && ms <= Math.min(TAG_MS, shot.ms * 0.6)) look.tag(place([here.lng, here.lat]), here);
      look.frame(caption(at), f / Math.max(1, total - 1));
      await out.add(false);
      if (f % 4 === 0) {
        onProgress(f / total, false);
        out.progress(f / total);
        await turn();
      }
    }
    return await out.finish();
  } catch (e) {
    await sink?.cancel().catch(() => undefined);
    throw e;
  } finally {
    map?.remove();
    box.remove();
    void lock?.release().catch(() => undefined);
  }
}

/** What goes over the map: the names, the traveller, and the trip's title and place in time. Same look as on screen. */
function overlay(g: CanvasRenderingContext2D, W: number, H: number, title: string) {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  const [bg, fg, muted, accent, line] = ["--bg", "--fg", "--muted", "--accent", "--line"].map(v);
  const font = (weight: number, px: number) => `${weight} ${px}px ${v("--font-sans") || "system-ui, sans-serif"}`;
  const pad = 20;
  const short = (text: string, max: number) => {
    if (g.measureText(text).width <= max) return text;
    const chars = [...text];
    while (chars.length && g.measureText(`${chars.join("")}…`).width > max) chars.pop();
    return `${chars.join("").trimEnd()}…`;
  };
  const shade = (y0: number, y1: number, from: number, to: number) => {
    // The background colour, fading into the map
    const grad = g.createLinearGradient(0, y0, 0, y1);
    grad.addColorStop(0, `color-mix(in srgb, ${bg} ${from}%, transparent)`);
    grad.addColorStop(1, `color-mix(in srgb, ${bg} ${to}%, transparent)`);
    g.fillStyle = grad;
    g.fillRect(0, Math.min(y0, y1), W, Math.abs(y1 - y0));
  };
  const icons = new Map(Object.entries(ICONS).map(([k, d]) => [k, new Path2D(d)]));
  g.textBaseline = "alphabetic";
  return {
    head([x, y]: readonly [number, number], color: string) {
      g.beginPath();
      g.arc(x, y, 15, 0, 7);
      g.globalAlpha = 0.3;
      g.fillStyle = color;
      g.fill();
      g.globalAlpha = 1;
      g.beginPath();
      g.arc(x, y, 6.5, 0, 7);
      g.fill();
      g.lineWidth = 3;
      g.strokeStyle = "#fff";
      g.stroke();
    },
    tag([x, y]: readonly [number, number], s: LapseStop) {
      const sight = s.type === "sight";
      g.font = font(600, sight ? 15 : 13);
      const text = short(s.name.split("\n")[0], Math.min(260, W * 0.62));
      const h = sight ? 30 : 26;
      const w = g.measureText(text).width + 14 + 6 + 24;
      const x0 = x - w / 2;
      const y0 = y - 16 - h;
      g.beginPath();
      g.roundRect(x0, y0, w, h, h / 2);
      g.fillStyle = sight ? fg : bg;
      g.fill();
      if (!sight) (g.lineWidth = 1), (g.strokeStyle = line), g.stroke();
      const ink = sight ? bg : fg;
      g.save();
      g.translate(x0 + 12, y0 + h / 2 - 7);
      g.scale(14 / 24, 14 / 24);
      g.strokeStyle = ink;
      g.lineWidth = 2.2;
      g.lineCap = g.lineJoin = "round";
      g.stroke(icons.get(s.type)!);
      g.restore();
      g.fillStyle = ink;
      g.fillText(text, x0 + 32, y0 + h / 2 + (sight ? 5 : 4.5));
    },
    frame([top, main]: [string, string], done: number) {
      shade(0, 84, 80, 0);
      g.fillStyle = fg;
      g.font = font(700, 21);
      g.fillText(short(title, W - pad * 2), pad, 40);
      shade(H - 128, H, 0, 92);
      g.fillStyle = muted;
      g.font = font(500, 14);
      g.fillText(short(top, W - pad * 2), pad, H - 58);
      g.fillStyle = fg;
      g.font = font(700, 21);
      g.fillText(short(main, W - pad * 2), pad, H - 32);
      g.font = font(400, 9.5);
      g.fillStyle = muted;
      const credit = "© OpenStreetMap · Protomaps";
      g.fillText(credit, W - pad - g.measureText(credit).width, H - 11);
      g.fillStyle = accent;
      g.fillRect(0, H - 3, W * done, 3);
    },
  };
}
