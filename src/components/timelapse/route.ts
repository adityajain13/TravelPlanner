import type { SnapItem, TripSnapshot } from "../../lib/snapshots";
import { distanceKm } from "../../lib/geocode";
import { isHome } from "../../lib/sights";
import { dayColor } from "../../lib/colors";
import { pathKey } from "../../lib/routing";
import type { Story } from "./story";

type Pt = [number, number]; // [lng, lat]

export type StopType = "sight" | "food" | "shop" | "bed" | "transit" | "flight";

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

/** A flight with its airports, times as instants (for putting connections in order). */
export interface LapseFlight {
  from: { code: string; name: string; city: string; lat: number; lng: number };
  to: { code: string; name: string; city: string; lat: number; lng: number };
  startDate: string;
  endDate: string;
  departs: number;
  arrives: number;
  arc: Pt[];
}

type Entry = SnapItem & { date: string; color: string; lng: number; lat: number; as?: StopType; /** The flight that lands here. */ arc?: Pt[] };

const ll = (p: { lng: number; lat: number }): Pt => [p.lng, p.lat];
const sameSpot = (a: { lng: number; lat: number }, b: { lng: number; lat: number }, km = 0.15) => distanceKm(ll(a), ll(b)) < km;

/** Adds the day's booked visits and meals between its stops, and the hotel you went back to at the end. */
function withBookings(day: Entry[], date: string, color: string, bookings: LapseBooking[], saved: Map<string, Pt[]>, typeFor: (i: Entry) => StopType): Entry[] {
  const out = [...day];
  const entry = (b: LapseBooking, as: StopType): Entry => ({ id: `res:${b.id}:${date}`, kind: "place", name: b.title, section: `day:${date}`, order: "", startTime: b.startTime, lat: b.lat!, lng: b.lng!, date, color, as });
  const pinned = bookings.filter((b) => b.lat != null && b.lng != null && b.startDate);
  for (const b of pinned.filter((x) => (x.type === "restaurant" || x.type === "other") && x.startDate === date).sort((x, y) => (x.startTime ?? "").localeCompare(y.startTime ?? ""))) {
    const e = entry(b, b.type === "restaurant" ? "food" : "sight");
    const title = e.name.toLowerCase();
    // On the day as a stop too, or a ticket each for the two of you. A shop in the same building is something else
    if (out.some((x) => (sameSpot(x, e) && typeFor(x) === e.as) || (sameSpot(x, e, 1.5) && title.includes(x.name.toLowerCase())))) continue;
    // The plan routes a day through its bookings, so the saved routes tell where it goes. Without them: where it's
    // least out of the way, among the places its time allows
    let slot = -1;
    let least = Infinity;
    const first = e.startTime ? out.reduce((k, x, n) => (x.startTime && x.startTime <= e.startTime! ? n + 1 : k), 0) : 0;
    const later = e.startTime ? out.findIndex((x, n) => n >= first && !!x.startTime && x.startTime > e.startTime!) : -1;
    for (let n = 0; n <= out.length; n++) {
      const [p, q] = [out[n - 1], out[n]];
      const known = (!p || saved.has(pathKey(ll(p), ll(e)))) && (!q || saved.has(pathKey(ll(e), ll(q))));
      if (!(known && (p || q)) && (n < first || (later >= 0 && n > later))) continue;
      const extra = (p ? distanceKm(ll(p), ll(e)) : 0) + (q ? distanceKm(ll(e), ll(q)) : 0) - (p && q ? distanceKm(ll(p), ll(q)) : 0) - (known && (p || q) ? 1e5 : 0);
      if (extra < least) (least = extra), (slot = n);
    }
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
  /** You flew here. */
  air?: boolean;
  /** Planned for another day. */
  from?: string;
}

const kmOf = (path: Pt[]) => path.reduce((s, p, i) => (i ? s + distanceKm(path[i - 1], p) : 0), 0);

interface Saved {
  a: Pt;
  b: Pt;
  path: Pt[];
}
/** Saved routes with where they start and end, both ways round. */
const savedList = (saved: Map<string, Pt[]>): Saved[] =>
  [...saved].flatMap(([key, path]) => {
    const [a, b] = key.split(">").map((p) => p.split(",").map(Number) as Pt);
    return [{ a, b, path }, { a: b, b: a, path: [...path].reverse() }];
  });

/** Two pins for one place (the hotel as a stop and as a booking) can sit a little apart. */
const NEAR_KM = 0.15;
const near = (p: Pt, q: Pt, km = NEAR_KM) => Math.abs(p[1] - q[1]) < km / 100 && distanceKm(p, q) < km;

/**
 * The way from one stop to the next: the saved route (or the one saved for the way back), or two saved routes that meet
 * on the way, such as last night's to the hotel and this morning's from it. Null when nothing was saved.
 */
function wayBetween(a: Pt, b: Pt, routes: Saved[]): Pt[] | null {
  let best: Pt[] | null = null;
  let off = Infinity;
  const from = routes.filter((r) => near(r.a, a));
  for (const r of from) {
    if (!near(r.b, b)) continue;
    const d = distanceKm(r.a, a) + distanceKm(r.b, b);
    if (d < off) (off = d), (best = r.path);
  }
  if (best) return best;
  const into = routes.filter((r) => near(r.b, b));
  let km = 4 * distanceKm(a, b) + 3; // further than that isn't the way there
  for (const x of from)
    for (const y of into) {
      if (!near(x.b, y.a, 1)) continue;
      const way = [...x.path, ...y.path];
      const len = kmOf(way);
      if (len < km) (km = len), (best = way);
    }
  return best;
}

/** `way` cut in two where it passes closest to `p`. */
function splitAt(way: Pt[], p: Pt): { to: Pt[]; onward: Pt[]; off: number } {
  let k = 0;
  let off = Infinity;
  way.forEach((q, n) => {
    const d = distanceKm(q, p);
    if (d < off) (off = d), (k = n);
  });
  return { to: [...way.slice(0, k + 1), p], onward: [p, ...way.slice(k)], off };
}

/** Puts the day's flights in: each stop goes before, between or after them, by the airport it's nearest to. */
function withFlights(day: Entry[], date: string, color: string, flights: LapseFlight[]): Entry[] {
  const events = flights
    .flatMap((f) => [
      { at: f.departs, on: f.startDate, lands: false, port: f.from, f },
      { at: f.arrives, on: f.endDate, lands: true, port: f.to, f },
    ])
    .filter((e) => e.on === date)
    .sort((x, y) => x.at - y.at || Number(x.lands) - Number(y.lands));
  if (!events.length) return day;
  const pin = (e: (typeof events)[number]): Entry => ({ id: `air:${e.port.code}:${e.at}:${e.lands}`, kind: "place", name: `${e.port.city || e.port.name} (${e.port.code})`, section: `day:${date}`, order: "", lat: e.port.lat, lng: e.port.lng, date, color, as: "flight", ...(e.lands ? { arc: e.f.arc } : {}) });
  // Gap n comes before event n; you're on the ground in it unless the event before is a take-off or the next a landing
  const km = (n: number, i: Entry) => {
    const [prev, next] = [events[n - 1], events[n]];
    if ((prev && !prev.lands) || next?.lands) return Infinity;
    return Math.min(...[prev, next].filter(Boolean).map((e) => distanceKm([e.port.lng, e.port.lat], [i.lng, i.lat])));
  };
  const out: Entry[] = [];
  let gap = 0;
  for (const i of day) {
    let best = gap;
    for (let n = gap; n <= events.length; n++) if (km(n, i) < km(best, i)) best = n;
    for (; gap < best; gap++) out.push(pin(events[gap]));
    out.push(i);
  }
  for (; gap < events.length; gap++) out.push(pin(events[gap]));
  return out;
}

/**
 * The trip's stops in order, bookings and each night's hotel included; with `sightsOnly` the rest are dots on the side. Homes are left out: a replay is something
 * you show people. `passing`: navigation points, which the route goes through without a pin.
 */
export function lapseStops(trip: TripSnapshot, story: Story, colors?: Record<string, string>, saved: Map<string, Pt[]> = new Map(), o: { sightsOnly?: boolean; passing?: Set<string>; bookings?: LapseBooking[]; flights?: LapseFlight[] } = {}): LapseStop[] {
  const told = new Map(story.days.flatMap((d) => d.stops).map((s) => [s.item.id, s]));
  const flights = o.flights ?? [];
  // Days with no stops still have their flights, and nights somewhere
  const nights = (o.bookings ?? []).filter((b) => b.type === "lodging" && b.lat != null && b.startDate).map((b) => b.startDate!);
  const dates = [...new Set([...story.days.map((d) => d.date), ...nights, ...flights.flatMap((f) => [f.startDate, f.endDate])])].sort();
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
    all.push(...withFlights(withBookings(day, date, color, o.bookings ?? [], saved, typeFor), date, color, flights));
  }

  const anySight = all.some(isSight);
  const out: LapseStop[] = [];
  let dots: LapseStop["dots"] = [];
  let path: Pt[] = [];
  let guess = false;
  const routes = savedList(saved);
  let prev: Pt | undefined;
  /** The rest of a route that was cut at the stop before. */
  let onward: Pt[] | null = null;
  let air = false;
  for (const [n, i] of all.entries()) {
    const here: Pt = [i.lng, i.lat];
    const rest = onward;
    onward = null;
    // Through every stop on the way, food and stations included: that's the way you went
    if (prev && out.length && distanceKm(prev, here) > 0.05) {
      let way = rest;
      if (i.arc && near(prev, i.arc[0], 5)) (way = i.arc), (air = true);
      way ??= wayBetween(prev, here, routes);
      const next = all[n + 1];
      if (!way && next && !next.arc) {
        // No route to this one, but there is one past it: along that, and a short way off it
        const past = wayBetween(prev, ll(next), routes);
        if (past) {
          const cut = splitAt(past, here);
          way = cut.to;
          onward = cut.onward;
          if (cut.off > 1) guess = true;
        }
      }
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
    out.push({ id: i.id, name: i.name, lng: i.lng, lat: i.lat, date: i.date, color: i.color, type: typeFor(i), dots, path, guess, ...(air ? { air } : {}), from: told.get(i.id)?.from });
    dots = [];
    path = [];
    guess = false;
    air = false;
  }
  // Whatever came after the last sight still shows
  if (out.length) out[out.length - 1].dots.push(...dots);
  return out;
}
