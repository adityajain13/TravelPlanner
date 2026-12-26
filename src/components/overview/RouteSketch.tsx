import { useState } from "react";
import type { MiniMap } from "../../lib/miniMaps";
import type { DayWay } from "../../lib/overview";

const W = 200;
const H = 90;
const P = 14;
// Snapshot box (same aspect as the map picture from lib/miniMaps)
const MINI_W = 400;
const MINI_H = 192;

type Pt = [number, number];
type Place = (p: Pt) => readonly [number, number];

/** Fits `frame` in the sketch's W x H box. Lng is scaled by cos(lat) so the sketch keeps its real shape. */
function sketchPlace(frame: Pt[]): Place {
  const cos = Math.cos((frame.reduce((s, p) => s + p[1], 0) / frame.length) * (Math.PI / 180));
  const xs = frame.map(([lng]) => lng * cos);
  const ys = frame.map(([, lat]) => -lat);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;
  const k = Math.min((W - 2 * P) / spanX, (H - 2 * P) / spanY);
  const ox = P + (W - 2 * P - spanX * k) / 2;
  const oy = P + (H - 2 * P - spanY * k) / 2;
  return ([lng, lat]) => [ox + (lng * cos - minX) * k, oy + (-lat - minY) * k];
}

const world = ([lng, lat]: Pt): Pt => [(lng + 180) / 360, (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2];
/** Where anything lands on a map picture, worked out from two places whose spots on it are known (the furthest apart). */
function miniPlace(frame: Pt[], mini: MiniMap): Place {
  const at = mini.pts.map(([x, y]) => [x * MINI_W, y * MINI_H] as const);
  const w = frame.slice(0, at.length).map(world);
  let far = 0;
  let scale = 0;
  let from = 0;
  for (let i = 0; i < w.length; i++)
    for (let j = i + 1; j < w.length; j++) {
      const d = Math.hypot(w[i][0] - w[j][0], w[i][1] - w[j][1]);
      if (d > far) (far = d), (from = i), (scale = Math.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1]) / d);
    }
  return (p) => {
    const [x, y] = world(p);
    return [at[from][0] + (x - w[from][0]) * scale, at[from][1] + (y - w[from][1]) * scale];
  };
}

/** A route as a line in the picture, without the detail that's too small to see. */
function lineOf(coords: Pt[], place: Place): string {
  const out: (readonly [number, number])[] = [];
  coords.forEach((c, i) => {
    const p = place(c);
    const last = out[out.length - 1];
    if (!last || i === coords.length - 1 || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1.2) out.push(p);
  });
  return out.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
}

/**
 * A tiny map of the day's pinned stops: its routes (dotted where there's none yet), first stop filled, last stop ringed.
 * `frame`: everything the picture covers, the stops first.
 * With `mini` (a real map snapshot), the same marks sit on the picture instead.
 */
export function RouteSketch({ points, frame = points, way, color, mini, className = "h-24" }: { points: Pt[]; frame?: Pt[]; way?: DayWay[]; color: string; mini?: MiniMap; className?: string }) {
  // A map that was there from the start just shows; one that arrives later fades in over the sketch
  const [instant] = useState(!!mini);
  if (!points.length) return null;
  const vw = mini ? MINI_W : W;
  const vh = mini ? MINI_H : H;
  const place = mini ? miniPlace(frame, mini) : sketchPlace(frame);
  const pts = points.map(place);
  // The bigger box needs bigger marks
  const s = mini ? 2 : 1;
  const last = pts.length - 1;
  return (
    <div className={`relative ${className} overflow-hidden rounded-xl bg-surface-2`}>
      {mini && <MiniImage key={mini.url} url={mini.url} instant={instant} />}
      <svg viewBox={`0 0 ${vw} ${vh}`} className={mini ? "absolute inset-0 size-full" : "size-full"} preserveAspectRatio={mini ? "xMidYMid slice" : undefined} aria-hidden>
        {pts.length === 1 && <circle cx={mini ? pts[0][0] : W / 2} cy={mini ? pts[0][1] : H / 2} r={6 * s} fill={color} />}
        {pts.length > 1 &&
          (way ?? [{ coords: points, real: false }]).map((l, i) => (
            <polyline key={`w${i}`} points={lineOf(l.coords, place)} fill="none" stroke={color} strokeWidth={(l.real ? 2 : 3) * s} strokeDasharray={l.real ? undefined : `${s} ${6 * s}`} strokeLinecap="round" strokeLinejoin="round" />
          ))}
        {/* White halo under each mark so the dots read on the map (the plain sketch has no map under it) */}
        {mini &&
          pts.map(([x, y], i) => <circle key={`h${i}`} cx={x} cy={y} r={(i === 0 || i === last ? 7.5 : 5.5) * s} fill="#fff" />)}
        {pts.slice(1, last).map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={4 * s} fill={color} />
        ))}
        {pts.length > 1 && <circle cx={pts[last][0]} cy={pts[last][1]} r={6 * s} className="fill-surface-2" stroke={color} strokeWidth={3 * s} />}
        {pts.length > 1 && <circle cx={pts[0][0]} cy={pts[0][1]} r={6 * s} fill={color} />}
      </svg>
    </div>
  );
}

/** The snapshot fades in once it has loaded; the sketch underneath shows until then. */
function MiniImage({ url, instant }: { url: string; instant: boolean }) {
  const [loaded, setLoaded] = useState(instant);
  return <img src={url} alt="" onLoad={() => setLoaded(true)} className={`absolute inset-0 size-full object-cover transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`} />;
}
