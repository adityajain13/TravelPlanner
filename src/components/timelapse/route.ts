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

/** A booking with a spot on the map: where you slept, ate or had a ticket for. */
export interface LapseBooking {
  id: string;
  type: string;
  title: string;
  startDate?: string;
  startTime?: string;
  endDate?: string;
  lat?: number;
  lng?: number;
}

type Entry = SnapItem & { date: string; color: string; lng: number; lat: number; as?: StopType };

const ll = (p: { lng: number; lat: number }): Pt => [p.lng, p.lat];
const sameSpot = (a: { lng: number; lat: number }, b: { lng: number; lat: number }, km = 0.15) => distanceKm(ll(a), ll(b)) < km;

/** Adds the day's booked visits and meals between its stops, and the hotel you went back to at the end. */
function withBookings(day: Entry[], date: string, color: string, bookings: LapseBooking[], saved: Map<string, Pt[]>, typeFor: (i: Entry) => StopType): Entry[] {
  const out = [...day];
  const entry = (b: LapseBooking, as: StopType): Entry => ({ id: `res:${b.id}:${date}`, kind: "place", name: b.title, section: `day:${date}`, order: "", startTime: b.startTime, lat: b.lat!, lng: b.lng!, date, color, as });
  const pinned = bookings.filter((b) => b.lat != null && b.lng != null && b.startDate);
  for (const b of pinned.filter((x) => (x.type === "restaurant" || x.type === "other") && x.startDate === date).sort((x, y) => (x.startTime ?? "").localeCompare(y.startTime ?? ""))) {
    const e = entry(b, b.type === "restaurant" ? "food" : "sight");
    // On the day as a stop too, or a ticket each for the two of you. A shop in the same building is something else
    if (out.some((x) => sameSpot(x, e) && (typeFor(x) === e.as || x.name.toLowerCase() === e.name.toLowerCase()))) continue;
    // The plan routes a day through its bookings, so the saved routes tell where it goes; else its time does
    let best = 0;
    let slot = -1;
    for (let n = 0; n <= out.length; n++) {
      const score = (n > 0 && saved.has(pathKey(ll(out[n - 1]), ll(e))) ? 1 : 0) + (n < out.length && saved.has(pathKey(ll(e), ll(out[n]))) ? 1 : 0);
      if (score > best) (best = score), (slot = n);
    }
    if (slot < 0) slot = e.startTime ? out.findIndex((x) => !!x.startTime && x.startTime > e.startTime!) : -1;
    out.splice(slot < 0 ? out.length : slot, 0, e);
  }
  const hotel = pinned.find((b) => b.type === "lodging" && b.startDate! <= date && (b.endDate ?? b.startDate!) > date && !isHome(b.title));
  if (hotel) {
    const e = entry(hotel, "bed");
    if (!out.length || !sameSpot(out[out.length - 1], e)) out.push(e);
  }
  return out;
}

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
 * The trip's stops in order, bookings and each night's hotel included; with `sightsOnly` the rest are dots on the side. Homes are left out: a replay is something
 * you show people. `passing`: navigation points, which the route goes through without a pin.
 */
export function lapseStops(trip: TripSnapshot, story: Story, colors?: Record<string, string>, saved: Map<string, Pt[]> = new Map(), o: { sightsOnly?: boolean; passing?: Set<string>; bookings?: LapseBooking[] } = {}): LapseStop[] {
  const told = new Map(story.days.flatMap((d) => d.stops).map((s) => [s.item.id, s]));
  const dates = story.days.map((d) => d.date);
  const start = trip.startDate ? Date.parse(trip.startDate) : NaN;
  const isSight = (i: Entry) => i.as === "sight" || told.has(i.id);
  const typeFor = (i: Entry) => i.as ?? typeOf(i, isSight(i));
  const all: Entry[] = [];
  for (const date of dates) {
    const n = Number.isNaN(start) ? dates.indexOf(date) : Math.round((Date.parse(date) - start) / 86_400_000);
    const color = dayColor(Math.max(0, n), date, colors);
    const day: Entry[] = [];
    for (const i of trip.items.filter((x) => x.section === `day:${date}`).sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0)))
      if (i.kind === "place" && i.lat != null && i.lng != null && !isHome(i.name, i.category)) day.push({ ...i, lng: i.lng, lat: i.lat, date, color });
    all.push(...withBookings(day, date, color, o.bookings ?? [], saved, typeFor));
  }

  const anySight = all.some(isSight);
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
    if (last && !isSight(i) && distanceKm([last.lng, last.lat], here) < 0.05 && !path.length) continue;
    if (o.sightsOnly && anySight && !isSight(i)) {
      dots.push({ lng: i.lng, lat: i.lat, color: i.color });
      continue;
    }
    out.push({ id: i.id, name: i.name, lng: i.lng, lat: i.lat, date: i.date, color: i.color, type: typeFor(i), dots, path, guess, from: told.get(i.id)?.from });
    dots = [];
    path = [];
    guess = false;
  }
  // Whatever came after the last sight still shows
  if (out.length) out[out.length - 1].dots.push(...dots);
  return out;
}
