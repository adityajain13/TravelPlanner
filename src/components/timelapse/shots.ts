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
/** Screen speed along a route. Longer ways pull the camera out instead of rushing it. */
const PX_PER_S = 200;
/** The map has no more detail than this in the replay: closer in, these tiles are drawn larger. Keeps the download small. */
export const TILE_ZOOM = 12;

const toWorld = ([lng, lat]: Pt): Pt => [(lng + 180) / 360, (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2];
const toLngLat = ([x, y]: Pt): Pt => [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
/** Sets off and arrives gently. */
const smooth = (x: number) => x * x * (3 - 2 * x);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const EARTH_KM = 40075;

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

const STEPS = 400;

/** Riding along the route, camera on the traveller. */
function rideShot(path: Pt[], brief: boolean): Shot {
  const w = path.map(toWorld);
  const at = [0];
  for (let i = 1; i < w.length; i++) at.push(at[i - 1] + Math.hypot(w[i][0] - w[i - 1][0], w[i][1] - w[i - 1][1]));
  const total = at[at.length - 1] || 1e-12;
  const cosLat = Math.cos((path[0][1] * Math.PI) / 180);
  const km = total * EARTH_KM * cosLat;
  const ms = 1000 * clamp((brief ? 0.7 : 2.2) + (brief ? 0.8 : 0.95) * Math.log2(1 + km / 2), 0.9, 11);

  // Evenly spaced points along it
  const even: Pt[] = [];
  for (let n = 0, i = 1; n <= STEPS; n++) {
    const d = (n / STEPS) * total;
    while (i < w.length - 1 && at[i] < d) i++;
    const k = clamp((d - at[i - 1]) / (at[i] - at[i - 1] || 1), 0, 1);
    even.push([w[i - 1][0] + (w[i][0] - w[i - 1][0]) * k, w[i - 1][1] + (w[i][1] - w[i - 1][1]) * k]);
  }
  // The camera takes the corners wide, so a winding street doesn't shake it: each point averaged with its neighbours,
  // fewer of them towards the ends so it still starts and stops exactly on the pins
  const calm = even.map((_, n): Pt => {
    const r = Math.min(28, n, STEPS - n);
    let x = 0;
    let y = 0;
    for (let j = n - r; j <= n + r; j++) (x += even[j][0]), (y += even[j][1]);
    return [x / (2 * r + 1), y / (2 * r + 1)];
  });
  const pick = (pts: Pt[], u: number): Pt => {
    const n = Math.min(STEPS - 1, Math.floor(u * STEPS));
    const k = u * STEPS - n;
    return [pts[n][0] + (pts[n + 1][0] - pts[n][0]) * k, pts[n][1] + (pts[n + 1][1] - pts[n][1]) * k];
  };

  // Never further out than it can get to calmly, except on a flight
  const calmest = km > 800 ? 3 : STOP_ZOOM - (ms / 1000) * 0.42;
  const cruise = clamp(Math.log2((PX_PER_S * ms) / 1000 / total / 512), calmest, STOP_ZOOM);
  // Out on the way there, in towards the end
  const out = (t: number) => smooth(clamp(Math.min(t, 1 - t) / 0.42, 0, 1));
  return {
    ms,
    progress: smooth,
    head: (t) => toLngLat(pick(even, smooth(t))),
    camera: (t) => ({ center: toLngLat(pick(calm, smooth(t))), zoom: STOP_ZOOM + (cruise - STOP_ZOOM) * out(t) }),
  };
}

export const stopCamera = (s: LapseStop): Camera => ({ center: [s.lng, s.lat], zoom: STOP_ZOOM });
export const wholeTrip = (stops: LapseStop[], W: number, H: number) => fit(stops.map((s) => [s.lng, s.lat]), W, H);

/** `shots[n]` leads to stop n; the last one pulls back over the whole trip. */
export function planShots(stops: LapseStop[], W: number, H: number): Shot[] {
  if (!stops.length) return [];
  const all = wholeTrip(stops, W, H);
  return [
    zoomShot(all, stopCamera(stops[0]), 5500),
    ...stops.slice(1).map((s, i) => rideShot([[stops[i].lng, stops[i].lat], ...s.path, [s.lng, s.lat]], s.type !== "sight")),
    zoomShot(stopCamera(stops[stops.length - 1]), all, 5500),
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
