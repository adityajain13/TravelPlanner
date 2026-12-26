import type { LapseStop } from "./route";

/*
 * The replay's camera, worked out in full before it starts: one shot into the first stop, one along the route to each
 * next stop, and one back out over the whole trip. Knowing every position ahead is what lets the map load completely
 * first. All maths in Web Mercator, 0 to 1 across the world, as the map draws it.
 */

type Pt = [number, number];
export interface Camera {
  center: Pt; // [lng, lat]
  zoom: number;
}
export interface Shot {
  ms: number;
  /** Where the camera is at `t` (0 to 1). */
  camera(t: number): Camera;
  /** Along a route: how much of it is behind you (0 to 1), and where you are. */
  progress?(t: number): number;
  head?(t: number): Pt;
}

/** Zoom at a stop: a neighbourhood, with the next few streets around it. */
const STOP_ZOOM = 14;
/** Screen speed along a route, at most, whatever the zoom. Long ways pull the camera out instead of rushing it. */
const PX_PER_S = 260;
/** How fast the camera pulls out and comes back in, on average (zoom levels a second). */
const LEVELS_PER_S = 1.2;
/** The camera takes corners wide, averaging the route this far (px) either side of the traveller. */
const CALM_PX = 80;
/** The map has no more detail than this in the replay: closer in, these tiles are drawn larger. Keeps the download small. */
export const TILE_ZOOM = 12;

const toWorld = ([lng, lat]: Pt): Pt => [(lng + 180) / 360, (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2];
const toLngLat = ([x, y]: Pt): Pt => [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
/** Sets off and arrives gently. */
const smooth = (x: number) => x * x * (3 - 2 * x);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Frames all of the points. */
function fit(points: Pt[], W: number, H: number): Camera {
  const w = points.map(toWorld);
  const [x0, x1] = [Math.min(...w.map((p) => p[0])), Math.max(...w.map((p) => p[0]))];
  const [y0, y1] = [Math.min(...w.map((p) => p[1])), Math.max(...w.map((p) => p[1]))];
  const k = Math.min((W * 0.78) / Math.max(1e-9, x1 - x0), (H * 0.62) / Math.max(1e-9, y1 - y0));
  return { center: toLngLat([(x0 + x1) / 2, (y0 + y1) / 2]), zoom: clamp(Math.log2(k / 512), 1, STOP_ZOOM) };
}

/** Straight in or out: the spot both views share stays put on screen, as with a zoom lens. */
function zoomShot(a: Camera, b: Camera, ms: number): Shot {
  const [pa, pb] = [toWorld(a.center), toWorld(b.center)];
  const [sa, sb] = [2 ** -a.zoom, 2 ** -b.zoom];
  return {
    ms,
    camera(t) {
      const e = smooth(t);
      const zoom = a.zoom + (b.zoom - a.zoom) * e;
      const k = Math.abs(sa - sb) < 1e-12 ? 1 - e : (2 ** -zoom - sb) / (sa - sb);
      return { center: toLngLat([pb[0] + (pa[0] - pb[0]) * k, pb[1] + (pa[1] - pb[1]) * k]), zoom };
    },
  };
}

/** How a ride is paced: out to `cruise`, along, and back in, never faster on screen than PX_PER_S. `u`: distance covered, 0 to 1. */
interface Pace {
  s: number;
  cruise: number;
  zoom(t: number): number;
  u(t: number): number;
}
const SLICES = 240;
/** Distance covered (world units) while the camera pulls out to `cruise`, at PX_PER_S on screen and setting off gently. */
function rampOut(cruise: number): { s: number; far: number } {
  const s = Math.max(0.5, (STOP_ZOOM - cruise) / LEVELS_PER_S);
  let far = 0;
  for (let i = 0; i < 60; i++) {
    const k = (i + 0.5) / 60;
    far += ((PX_PER_S * smooth(Math.min(1, (k * s) / 0.5))) / (512 * 2 ** (STOP_ZOOM + (cruise - STOP_ZOOM) * smooth(k)))) * (s / 60);
  }
  return { s, far };
}
/** The quickest calm ride of this length: pulling out further covers ground faster, but takes time to do. */
function paceFor(total: number, least: number): Pace {
  let best = { s: Infinity, cruise: STOP_ZOOM, ramp: 0.5 };
  for (let cruise = STOP_ZOOM; cruise >= 3; cruise -= 0.1) {
    const r = rampOut(cruise);
    const left = total - 2 * r.far;
    if (left < 0) {
      if (cruise === STOP_ZOOM) best = { s: 2 * r.s, cruise, ramp: r.s };
      break;
    }
    const s = 2 * r.s + (left * 512 * 2 ** cruise) / PX_PER_S;
    if (s < best.s) best = { s, cruise, ramp: r.s };
  }
  // A few steps down the road: slower, not a blink
  const s = Math.max(least, best.s);
  const ramp = best.ramp / best.s;
  const zoom = (t: number) => STOP_ZOOM + (best.cruise - STOP_ZOOM) * smooth(clamp(Math.min(t, 1 - t) / ramp, 0, 1));
  // Same speed on screen throughout means more ground the further out the camera is
  const done = [0];
  for (let i = 0; i < SLICES; i++) {
    const t = (i + 0.5) / SLICES;
    done.push(done[i] + smooth(clamp((Math.min(t, 1 - t) * best.s) / 0.5, 0, 1)) / 2 ** zoom(t));
  }
  const u = (t: number) => {
    const i = Math.min(SLICES - 1, Math.floor(t * SLICES));
    return (done[i] + (done[i + 1] - done[i]) * (t * SLICES - i)) / done[SLICES];
  };
  return { s, cruise: best.cruise, zoom, u };
}

/** Riding along the route, camera on the traveller. */
function rideShot(path: Pt[], brief: boolean): Shot {
  const w = path.map(toWorld);
  // Distance to each point, and the sum of positions up to it (for averaging any stretch in one step)
  const at = [0];
  const sum: Pt[] = [[0, 0]];
  for (let i = 1; i < w.length; i++) {
    const d = Math.hypot(w[i][0] - w[i - 1][0], w[i][1] - w[i - 1][1]);
    at.push(at[i - 1] + d);
    sum.push([sum[i - 1][0] + (d * (w[i][0] + w[i - 1][0])) / 2, sum[i - 1][1] + (d * (w[i][1] + w[i - 1][1])) / 2]);
  }
  const total = at[at.length - 1] || 1e-12;
  /** The stretch of road at distance `d`, and the spot itself. */
  const find = (d: number): { i: number; p: Pt } => {
    let lo = 1;
    let hi = w.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (at[mid] < d) lo = mid + 1;
      else hi = mid;
    }
    const k = clamp((d - at[lo - 1]) / (at[lo] - at[lo - 1] || 1), 0, 1);
    return { i: lo, p: [w[lo - 1][0] + (w[lo][0] - w[lo - 1][0]) * k, w[lo - 1][1] + (w[lo][1] - w[lo - 1][1]) * k] };
  };
  const sumTo = (d: number): Pt => {
    const { i, p } = find(d);
    const e = d - at[i - 1];
    return [sum[i - 1][0] + (e * (p[0] + w[i - 1][0])) / 2, sum[i - 1][1] + (e * (p[1] + w[i - 1][1])) / 2];
  };
  const pace = paceFor(total, brief ? 0.9 : 2.2);
  return {
    ms: pace.s * 1000,
    progress: pace.u,
    head: (t) => toLngLat(find(pace.u(t) * total).p),
    camera(t) {
      const zoom = pace.zoom(t);
      const d = pace.u(t) * total;
      // Measured on screen, so the traveller never leaves the middle; nothing at the ends, which are exactly the pins
      const r = Math.min(CALM_PX / (512 * 2 ** zoom), d, total - d);
      if (r < total * 1e-6) return { center: toLngLat(find(d).p), zoom };
      const [a, b] = [sumTo(d - r), sumTo(d + r)];
      return { center: toLngLat([(b[0] - a[0]) / (2 * r), (b[1] - a[1]) / (2 * r)]), zoom };
    },
  };
}

export const stopCamera = (s: LapseStop): Camera => ({ center: [s.lng, s.lat], zoom: STOP_ZOOM });
export const wholeTrip = (stops: LapseStop[], W: number, H: number) => fit(stops.map((s) => [s.lng, s.lat]), W, H);

/** `shots[n]` leads to stop n; the last one pulls back over the whole trip. */
export function planShots(stops: LapseStop[], W: number, H: number): Shot[] {
  if (!stops.length) return [];
  const all = wholeTrip(stops, W, H);
  return [
    zoomShot(all, stopCamera(stops[0]), 7000),
    ...stops.slice(1).map((s, i) => rideShot([[stops[i].lng, stops[i].lat], ...s.path, [s.lng, s.lat]], s.type !== "sight")),
    zoomShot(stopCamera(stops[stops.length - 1]), all, 7000),
  ];
}

/** Every map tile the whole replay shows, as "z/x/y", in the order they're needed. */
export function tilesFor(shots: Shot[], width: number, height: number): string[] {
  // A little past the edges, for the frames between the moments checked here
  const [W, H] = [width + 160, height + 160];
  const out = new Set<string>();
  for (const s of shots) {
    const n = Math.ceil(s.ms / 50);
    for (let i = 0; i <= n; i++) {
      const { center, zoom } = s.camera(i / n);
      const [cx, cy] = toWorld(center);
      const z = clamp(Math.floor(zoom), 0, TILE_ZOOM);
      const across = 2 ** z;
      const px = 512 * 2 ** (zoom - z); // a tile's size on screen
      for (let x = Math.floor(cx * across - W / 2 / px); x <= Math.floor(cx * across + W / 2 / px); x++)
        for (let y = Math.max(0, Math.floor(cy * across - H / 2 / px)); y <= Math.min(across - 1, Math.floor(cy * across + H / 2 / px)); y++) out.add(`${z}/${((x % across) + across) % across}/${y}`);
    }
  }
  return [...out];
}
