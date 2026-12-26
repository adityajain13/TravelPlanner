import type { SnapItem, TripSnapshot } from "../../lib/snapshots";
import { distanceKm } from "../../lib/geocode";
import { isHome } from "../../lib/sights";
import { dayColor } from "../../lib/colors";
import { pathKey } from "../../lib/routing";
import type { Story } from "./story";

type Pt = [number, number]; // [lng, lat]

export type StopType = "sight" | "food" | "shop" | "bed" | "transit";

const TYPE_WORDS: [StopType, RegExp][] = [
  ["bed", /hotel|hostel|lodging|villa|ryokan|guest ?house|apartment|resort|\binn\b/i],
  ["food", /restaurant|caf[eé]|coffee|\bbar\b|\bpub\b|baker|ramen|sushi|food|juice|confection|diner|pizza|\btea\b|dessert|ice cream|izakaya|bistro|brewery|steak|burger/i],
  ["transit", /station|airport|terminal|\bstop\b|parking|rental|\bgas\b|fuel|toll|transit|ferry/i],
];
const typeOf = (i: SnapItem, sight: boolean): StopType => (sight ? "sight" : (TYPE_WORDS.find(([, re]) => re.test(i.category || i.name))?.[0] ?? "shop"));

/** One pin of the replay, in the order you went. */
export interface LapseStop {
  id: string;
  name: string;
  lng: number;
  lat: number;
  date: string;
  color: string;
  /** What it is. Sights get a bigger pin and more time than the rest. */
  type: StopType;
  /** With sights only: food, shops, stations and beds since the pin before, as faint dots. */
  dots: { lng: number; lat: number; color: string }[];
  /** The way here from the pin before, along the trip's saved roads and tracks. Empty for the first. */
  path: Pt[];
  /** Some of `path` is a straight line: no route was saved for it. */
  guess: boolean;
  /** Planned for another day. */
  from?: string;
}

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

/**
 * The trip's stops in order; with `sightsOnly` the rest are dots on the side. Homes are left out: a replay is something
 * you show people. `passing`: navigation points, which the route goes through without a pin.
 */
export function lapseStops(trip: TripSnapshot, story: Story, colors?: Record<string, string>, saved: Map<string, Pt[]> = new Map(), o: { sightsOnly?: boolean; passing?: Set<string> } = {}): LapseStop[] {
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
  for (const i of all) {
    const here: Pt = [i.lng, i.lat];
    // Through every stop on the way, food and stations included: that's the way you went
    if (prev && out.length && distanceKm(prev, here) > 0.05) {
      const way = wayBetween(prev, here, saved);
      if (!way) guess = true;
      path.push(...(way ?? [prev, here]));
    }
    prev = here;
    if (o.passing?.has(i.id)) continue;
    const last = out[out.length - 1];
    // Left the hotel and came straight back, or two stops in one building: nowhere to travel to
    if (last && !told.has(i.id) && distanceKm([last.lng, last.lat], here) < 0.05 && !path.length) continue;
    if (o.sightsOnly && anySight && !told.has(i.id)) {
      dots.push({ lng: i.lng, lat: i.lat, color: i.color });
      continue;
    }
    out.push({ id: i.id, name: i.name, lng: i.lng, lat: i.lat, date: i.date, color: i.color, type: typeOf(i, told.has(i.id)), dots, path, guess, from: told.get(i.id)?.from });
    dots = [];
    path = [];
    guess = false;
  }
  // Whatever came after the last sight still shows
  if (out.length) out[out.length - 1].dots.push(...dots);
  return out;
}
