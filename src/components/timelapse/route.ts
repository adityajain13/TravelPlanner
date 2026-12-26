import type { SnapItem, TripSnapshot } from "../../lib/snapshots";
import { distanceKm } from "../../lib/geocode";
import { isHome } from "../../lib/sights";
import { dayColor } from "../../lib/colors";
import { pathKey } from "../../lib/routing";
import type { Story } from "./story";

type Pt = [number, number]; // [lng, lat]

/** One pin of the replay, in the order you went. */
export interface LapseStop {
  id: string;
  name: string;
  lng: number;
  lat: number;
  date: string;
  color: string;
  /** Which part of the trip the camera shows for it. The camera only moves when this changes. */
  region: number;
  /** Food, shops, stations and beds since the pin before: faint dots that come along with this one. */
  dots: { lng: number; lat: number; color: string }[];
  /** The way here from the pin before, along the trip's saved roads and tracks. Empty for the first. */
  path: Pt[];
  /** Some of `path` is a straight line: no route was saved for it. */
  guess: boolean;
  /** Planned for another day. */
  from?: string;
}

/** A region grows until it's this wide (corner to corner): about a city, so its stops stay well apart on screen. */
const REGION_KM = 12;

const kmOf = (path: Pt[]) => path.reduce((s, p, i) => (i ? s + distanceKm(path[i - 1], p) : 0), 0);

/**
 * The way from one stop to the next: the saved route, or the one saved for the way back, or (overnight) the evening's
 * route to where you slept and the morning's from there. Null when nothing was saved.
 */
function wayBetween(a: Pt, b: Pt, saved: Map<string, Pt[]>): Pt[] | null {
  const there = saved.get(pathKey(a, b));
  if (there) return there;
  const back = saved.get(pathKey(b, a));
  if (back) return [...back].reverse();
  const [start, end] = pathKey(a, b).split(">");
  const near = (p: Pt, q: Pt) => distanceKm(p, q) < 1;
  let best: Pt[] | null = null;
  for (const [k1, out] of saved) {
    if (!k1.startsWith(`${start}>`)) continue;
    for (const [k2, into] of saved) {
      if (!k2.endsWith(`>${end}`) || !near(out[out.length - 1], into[0])) continue;
      const way = [...out, ...into];
      if (!best || kmOf(way) < kmOf(best)) best = way;
    }
  }
  return best;
}

/** How long the camera flies between regions this far apart. The line on the way there draws at the same pace. */
export const flyMs = (km: number) => Math.min(4200, 2000 + km * 8);
/** Sets off and arrives gently. */
export const smooth = (x: number) => x * x * (3 - 2 * x);

/** How long the line takes to get to a stop in the same region: longer for a longer way. */
export const growMs = (s: LapseStop) => (s.path.length ? 900 + Math.min(1900, kmOf(s.path) * 45) : 0);

/**
 * The trip's sights in order, with everything else as dots on the side. Homes are left out: a replay is something you
 * show people. A trip without sights plays its other stops.
 */
export function lapseStops(trip: TripSnapshot, story: Story, colors?: Record<string, string>, saved: Map<string, Pt[]> = new Map()): LapseStop[] {
  const told = new Map(story.days.flatMap((d) => d.stops).map((s) => [s.item.id, s]));
  const dates = story.days.map((d) => d.date);
  const start = trip.startDate ? Date.parse(trip.startDate) : NaN;
  const all: (SnapItem & { date: string; color: string; lng: number; lat: number })[] = [];
  for (const date of dates) {
    const n = Number.isNaN(start) ? dates.indexOf(date) : Math.round((Date.parse(date) - start) / 86_400_000);
    const color = dayColor(Math.max(0, n), date, colors);
    for (const i of trip.items.filter((x) => x.section === `day:${date}`).sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0)))
      if (i.kind === "place" && i.lat != null && i.lng != null && !isHome(i.name, i.category)) all.push({ ...i, lng: i.lng, lat: i.lat, date, color });
  }

  const anySight = all.some((i) => told.has(i.id));
  const out: LapseStop[] = [];
  let dots: LapseStop["dots"] = [];
  let path: Pt[] = [];
  let guess = false;
  let prev: Pt | undefined;
  let region = 0;
  let box: [number, number, number, number] | undefined; // west, south, east, north
  for (const i of all) {
    const here: Pt = [i.lng, i.lat];
    // Through every stop on the way, food and stations included: that's the way you went
    if (prev && out.length && distanceKm(prev, here) > 0.05) {
      const way = wayBetween(prev, here, saved);
      if (!way) guess = true;
      path.push(...(way ?? [prev, here]));
    }
    prev = here;
    if (anySight && !told.has(i.id)) {
      dots.push({ lng: i.lng, lat: i.lat, color: i.color });
      continue;
    }
    const grown: typeof box = box ? [Math.min(box[0], i.lng), Math.min(box[1], i.lat), Math.max(box[2], i.lng), Math.max(box[3], i.lat)] : [i.lng, i.lat, i.lng, i.lat];
    if (box && distanceKm([grown[0], grown[1]], [grown[2], grown[3]]) > REGION_KM) {
      region++;
      box = [i.lng, i.lat, i.lng, i.lat];
    } else box = grown;
    out.push({ id: i.id, name: i.name, lng: i.lng, lat: i.lat, date: i.date, color: i.color, region, dots, path, guess, from: told.get(i.id)?.from });
    dots = [];
    path = [];
    guess = false;
  }
  // Whatever came after the last sight still shows
  if (out.length) out[out.length - 1].dots.push(...dots);
  return out;
}
