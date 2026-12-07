import type { Bookend } from "../components/DayCompare";
import type { Pin, Route } from "../components/TripMap";
import type { SectionInfo } from "../components/Section";
import { carSameSpot, chipPin, dayChips, slotFor, stopTime, type DayChip } from "./dayChips";
import { dayColor, LIST_COLOR } from "./colors";
import { daysBetween } from "./dates";
import { flightAirports, flightArc, flightInstant, type Airport, type AirportDb } from "./airports";
import { departureTime, legKey, type LegRequest, type LegState, type TravelMode } from "./routing";
import { RES_GLYPH } from "./pinArt";
import { autoTimes, DEFAULT_DAY_START, DEFAULT_STAY, fixedBlocks } from "./autoTime";
import { dayStartOf, draftSection, isDraftSection, mainPlanName, sectionsFor, type Item, type Reservation, type TripState } from "./trips";
import { goesTo, isRideStop, stopLabels, visibleTo, withRides } from "./branches";

export const ORPHAN = "orphan";

export function groupItems(state: TripState) {
  const order = sectionsFor(state);
  const days = daysBetween(state.meta.startDate, state.meta.endDate);
  const bySection = new Map<string, Item[]>(order.map((s) => [s, []]));
  const orphans: Item[] = [];
  const draftItems = new Map<string, Item[]>();
  for (const it of state.items)
    if (isDraftSection(it.section)) (draftItems.get(it.section) ?? draftItems.set(it.section, []).get(it.section)!).push(it);
    else (bySection.get(it.section) ?? orphans).push(it);
  return { order, days, bySection, orphans, draftItems };
}

export function buildSections(state: TripState, grouped: ReturnType<typeof groupItems>, dayDraft: Record<string, string>): SectionInfo[] {
  const { order, days, bySection, orphans, draftItems } = grouped;
  const sections: SectionInfo[] = order.map((key) => {
    if (key.startsWith("list:")) {
      const l = state.lists.find((x) => `list:${x.id}` === key)!;
      return { key, kind: "list", title: l.title, listId: l.id, color: LIST_COLOR, items: bySection.get(key)! };
    }
    const date = key.slice(4);
    const i = days.indexOf(date);
    const drafts = state.drafts.filter((d) => d.date === date);
    const shown = drafts.find((d) => d.id === dayDraft[date]);
    return {
      key,
      kind: "day",
      date,
      dayNumber: i + 1,
      color: dayColor(i, date, state.meta.dayColors),
      items: shown ? (draftItems.get(draftSection(shown.id)) ?? []) : bySection.get(key)!,
      writeKey: shown ? draftSection(shown.id) : key,
      versions: drafts.length ? [{ name: mainPlanName(state.meta, date), id: undefined }, ...drafts.map((d) => ({ id: d.id, name: d.name }))] : undefined,
      draftId: shown?.id,
    };
  });
  if (orphans.length)
    sections.push({ key: ORPHAN, kind: "list", title: "Outside trip dates", color: LIST_COLOR, items: orphans, readonlyTitle: true });
  return sections;
}

/* ---- Routing a day: pins, legs (stop to stop, hotel, airports), and where each day starts/ends ---- */

type Flight = { r: Reservation; dep: Airport; arr: Airport; arrDate: string };
type Leg = { section: string; ver: string; ghost?: boolean; who?: string[]; toId: string; color: string; req: LegRequest; label?: string; /** Stop→stop legs: the stop it leaves from */ fromName?: string };

/** What every day's routing needs to know about the whole trip. */
function tripContext(state: TripState, airportDb: AirportDb | null) {
  // Where you slept / sleep: lodging bookings with a pin, for legs from and back to the hotel
  const hotels = state.reservations.filter((r) => r.type === "lodging" && r.lat != null && r.lng != null && r.startDate);
  // Flights by day, so days start at the arrival airport and end at the departure airport
  const flightsOn: Flight[] = [];
  if (airportDb)
    for (const r of state.reservations) {
      const ends = flightAirports(r, airportDb);
      if (ends && r.startDate && !flightsOn.some((f) => f.r.startDate === r.startDate && f.r.startTime === r.startTime && f.dep.code === ends[0].code))
        flightsOn.push({ r, dep: ends[0], arr: ends[1], arrDate: r.endDate ?? r.startDate });
    }
  return {
    state,
    defaultMode: (state.meta.travelMode ?? "drive") as TravelMode,
    morningHotel: (d: string) => hotels.find((h) => h.startDate! < d && (h.endDate ?? h.startDate!) >= d),
    eveningHotel: (d: string) => hotels.find((h) => h.startDate! <= d && (h.endDate ?? h.startDate!) > d),
    flightsOn,
  };
}
type Ctx = ReturnType<typeof tripContext>;

const timeOf = (t?: string) => (t && /^\d{1,2}:\d{2}/.test(t) ? t.padStart(5, "0") : undefined);
/** A flight's departure or arrival clock time on `date`: the live (revised) one when it's on that same date, else the booked one. */
const flightHm = (r: Reservation, which: "dep" | "arr", date?: string) => {
  const live = which === "dep" ? r.live?.depAt : r.live?.arrAt;
  return live && date && live.startsWith(`${date}T`) ? timeOf(live.slice(11)) : timeOf(which === "dep" ? r.startTime : r.endTime);
};
const ll = (p: { lat: number; lng: number }): [number, number] => [p.lng, p.lat];
const samePoint = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) < 0.0005;

/**
 * The day's flights. A landing followed by another flight out of the same airport is a
 * connection, not where the day continues; likewise that onward flight isn't "leaving" from a stop.
 */
function dayFlights(ctx: Ctx, s: SectionInfo) {
  const todayOut = s.kind === "day" ? ctx.flightsOn.filter((f) => f.r.startDate === s.date) : [];
  const todayIn = s.kind === "day" ? ctx.flightsOn.filter((f) => f.arrDate === s.date) : [];
  const connects = (inb: Flight, out: Flight) => inb !== out && out.dep.code === inb.arr.code && (flightInstant(out.r, "dep") ?? 0) >= (flightInstant(inb.r, "arr") ?? 0);
  const landing = todayIn
    .filter((f) => !todayOut.some((o) => connects(f, o)))
    .sort((a, b) => (flightInstant(a.r, "arr") ?? 0) - (flightInstant(b.r, "arr") ?? 0))
    .at(-1);
  const leaving = todayOut
    .filter((o) => !todayIn.some((f) => connects(f, o)))
    .sort((a, b) => (flightInstant(a.r, "dep") ?? 0) - (flightInstant(b.r, "dep") ?? 0))[0];
  // Flying home (or on): every stop that day is nearer the airport you leave from than the one you
  // land at, so they come before the flight and the landing ends the day instead of starting it
  const pinned = s.items.filter((i) => i.kind === "place" && i.lat != null && i.lng != null);
  const d2 = (i: Item, a: Airport) => (i.lat! - a.lat) ** 2 + (i.lng! - a.lng) ** 2;
  if (landing && leaving && pinned.length && pinned.every((i) => d2(i, leaving.dep) < d2(i, landing.arr))) return { landing: undefined, leaving, landed: undefined };
  return { landing, leaving, landed: landing ? flightHm(landing.r, "arr", s.date) : undefined };
}
type DayFlights = ReturnType<typeof dayFlights>;

/** Where the day starts and ends (Compare's Start/End rows): any hotel booking counts here, pinned or not. */
function dayBookends(state: TripState, s: SectionInfo, f: DayFlights): { start?: Bookend; end?: Bookend } {
  const stays = state.reservations.filter((r) => r.type === "lodging" && r.startDate);
  const mh = stays.find((h) => h.startDate! < s.date! && (h.endDate ?? h.startDate!) >= s.date!);
  const eh = stays.find((h) => h.startDate! <= s.date! && (h.endDate ?? h.startDate!) > s.date!);
  return {
    start: f.landing ? { name: `${f.landing.arr.name} (${f.landing.arr.code})`, kind: "airport", time: f.landed } : mh ? { name: mh.title, kind: "hotel" } : undefined,
    end: f.leaving ? { name: `${f.leaving.dep.name} (${f.leaving.dep.code})`, kind: "airport", time: flightHm(f.leaving.r, "dep", f.leaving.r.startDate) } : eh ? { name: eh.title, kind: "hotel" } : undefined,
  };
}

/**
 * Adds legs for one day, one plan and one person's route (`lane`; undefined = everyone).
 * `skipSamePoint`: airport and night-hotel legs are dropped when they'd go nowhere; the morning
 * hotel leg and stop-to-stop legs never are (as before the split).
 */
function legAdder(s: SectionInfo, out: Leg[], ghost: boolean, lane: string | undefined) {
  return (toId: string, from: [number, number], to: [number, number], o: { mode: TravelMode; at?: string; label?: string; fromName?: string; skipSamePoint?: boolean }) => {
    if (o.skipSamePoint && samePoint(from, to)) return;
    const when = o.mode === "transit" ? departureTime(s.date!, o.at, to[0]) : undefined;
    out.push({ section: s.key, ver: s.writeKey ?? s.key, ghost, who: lane ? [lane] : undefined, toId, color: s.color, ...(o.label ? { label: o.label } : {}), ...(o.fromName ? { fromName: o.fromName } : {}), req: { key: legKey(o.mode, from, to, when), mode: o.mode, from, to, when } });
  };
}
type AddLeg = ReturnType<typeof legAdder>;

/** To the departure airport: from the last stop before take-off, else from where you slept. */
function departureLeg(ctx: Ctx, s: SectionInfo, items: Item[], f: DayFlights, add: AddLeg) {
  const { leaving, landing } = f;
  if (!leaving || s.kind !== "day") return;
  const depAt = flightHm(leaving.r, "dep", leaving.r.startDate);
  const placed = items.filter((i) => i.kind === "place" && i.lat != null);
  const timed = placed.some((i) => stopTime(i));
  // Untimed stops on a day you fly out (and don't also land): the flight comes after them
  const before = timed || leaving === landing ? placed.filter((i) => depAt && stopTime(i) && stopTime(i)! < depAt).at(-1) : placed.at(-1);
  const mh = ctx.morningHotel(s.date!);
  const from = before ? ([before.lng!, before.lat!] as [number, number]) : mh ? ll({ lat: mh.lat!, lng: mh.lng! }) : undefined;
  if (!from) return;
  // Leave about 3 hours before take-off (transit timetables)
  const at = depAt ? `${String(Math.max(0, +depAt.slice(0, 2) - 3)).padStart(2, "0")}${depAt.slice(2)}` : undefined;
  add(`dep:${leaving.r.title}|${leaving.r.startDate}`, from, ll(leaving.dep), { mode: ctx.state.meta.hotelLegModes?.[`${s.key}|dep`] ?? ctx.defaultMode, at, label: `To ${leaving.dep.name} (${leaving.dep.code})`, skipSamePoint: true });
}

/** Into each pinned stop: from the arrival airport or the hotel for the first, then stop to stop. Returns the last stop. */
function stopLegs(ctx: Ctx, s: SectionInfo, items: Item[], f: DayFlights, add: AddLeg): Item | null {
  const { landing, landed } = f;
  let prev: Item | null = null;
  let first = true;
  for (const it of items) {
    if (it.kind !== "place" || it.lat == null || it.lng == null) continue;
    const to: [number, number] = [it.lng, it.lat];
    const mode = it.travelMode ?? ctx.defaultMode;
    if (s.kind === "day" && first && landing && !(landed && stopTime(it) && stopTime(it)! < landed)) {
      // First stop after landing: from the arrival airport instead of a hotel
      first = false;
      add(it.id, ll(landing.arr), to, { mode, at: landed, label: `From ${landing.arr.name} (${landing.arr.code})`, skipSamePoint: true });
    }
    if (s.kind === "day" && first) {
      first = false;
      const h = ctx.morningHotel(s.date!);
      if (h) add(it.id, [h.lng!, h.lat!], to, { mode, at: it.startTime, label: `From ${h.title}` });
    }
    if (s.kind === "day" && prev) add(it.id, [prev.lng!, prev.lat!], to, { mode, at: prev.endTime ?? prev.startTime ?? it.startTime, fromName: prev.name });
    prev = it;
  }
  return prev;
}

/** Ending the day: straight from the airport to tonight's hotel if nothing follows the landing, else back from the last stop. */
function eveningLegs(ctx: Ctx, s: SectionInfo, f: DayFlights, prev: Item | null, add: AddLeg) {
  if (s.kind !== "day") return;
  const { landing, landed } = f;
  const mode = ctx.state.meta.hotelLegModes?.[s.key] ?? ctx.defaultMode;
  const landedLast = !!(landed && prev && stopTime(prev) && stopTime(prev)! < landed);
  if (landing && (!prev || landedLast)) {
    const h = ctx.eveningHotel(s.date!);
    if (h) add("end", ll(landing.arr), [h.lng!, h.lat!], { mode, at: landed, label: `${landing.arr.code} to ${h.title}`, skipSamePoint: true });
  }
  const night = prev && !(landing && landedLast) ? ctx.eveningHotel(s.date!) : undefined;
  if (night && prev) add("end", [prev.lng!, prev.lat!], [night.lng!, night.lat!], { mode, at: prev.endTime ?? prev.startTime ?? "18:00", label: `To ${night.title}`, skipSamePoint: true });
}

/** One route through a day (everyone's, or one person's when they go separately). */
function walkLane(ctx: Ctx, out: ItineraryParts, s: SectionInfo, items: Item[], ghost: boolean, lane?: string) {
  const f = dayFlights(ctx, s);
  if (f.landed) out.landings.set(s.writeKey ?? s.key, f.landed);
  if (s.kind === "day") out.bookends.set(s.writeKey ?? s.key, dayBookends(ctx.state, s, f));
  const add = legAdder(s, out.legs, ghost, lane);
  departureLeg(ctx, s, items, f, add);
  const last = stopLegs(ctx, s, items, f, add);
  eveningLegs(ctx, s, f, last, add);
}

/**
 * People going separately: the same leg on several routes becomes one leg (theirs together);
 * different legs into the same place get one chip per person, keyed "<id>#1", "<id>#2"…
 * A leg only some people take is named, even when it's the only one into its stop.
 */
function mergeLanes(mine: Leg[], people: string[], items: Item[]): Leg[] {
  const merged: Leg[] = [];
  for (const l of mine) {
    const same = merged.find((m) => m.toId === l.toId && m.req.key === l.req.key);
    if (same) same.who = [...(same.who ?? []), ...(l.who ?? [])];
    else merged.push({ ...l });
  }
  const byTo = new Map<string, Leg[]>();
  for (const l of merged) byTo.set(l.toId, [...(byTo.get(l.toId) ?? []), l]);
  for (const group of byTo.values()) {
    const above = placeAbove(items, group[0].toId);
    const named = group.length > 1 || !group[0].who || !people.every((p) => group[0].who!.includes(p));
    if (!named) {
      group[0].who = undefined; // everyone's leg: no name
      continue;
    }
    group.forEach((l, i) => {
      l.label = legLabel(l, above);
      if (group.length > 1 && i) l.toId = `${l.toId}#${i}`;
    });
  }
  return merged;
}

/** "Manish & Nishi · <label> · from <stop>": the stop is named when it isn't the card directly above. */
function legLabel(l: Leg, above: string | undefined): string {
  const from = l.fromName && l.fromName !== above ? `from ${l.fromName}` : undefined;
  return [l.who?.join(" & "), l.label, from].filter(Boolean).join(" · ");
}

/** The name of the place listed just above a stop (waypoints count), if any. */
function placeAbove(items: Item[], id: string): string | undefined {
  for (let j = items.findIndex((x) => x.id === id) - 1; j >= 0; j--) if (items[j].kind === "place" && !items[j].rideKind) return items[j].name; // drop-off/pick-up rows aren't cards above it
  return undefined;
}

/**
 * Ride legs get their names: the driver's into a drop-off or pick-up, and the riders' into the place
 * they're driven to ("with Me"). Names are added in mergeLanes, so this runs before it.
 */
function rideLabels(mine: Leg[], items: Item[]) {
  for (const l of mine) {
    const it = items.find((x) => x.id === l.toId);
    if (it && isRideStop(it)) l.label = it.rideKind === "drop" ? "Drop off" : "Pick up";
    else if (it?.ride?.drop) l.label = [l.label, `with ${it.ride.by}`].filter(Boolean).join(" · ");
  }
}

/** A day's legs: one route, or one per person when some stops are only theirs. */
function walkDay(ctx: Ctx, out: ItineraryParts, s: SectionInfo, ghost: boolean) {
  const people = ctx.state.meta.travelers ?? [];
  const split = s.kind === "day" && people.length > 1 && s.items.some((i) => i.kind === "place" && i.who?.length);
  if (!split) return walkLane(ctx, out, s, s.items, ghost);
  // The drop-offs and pick-ups are stops on the driver's route (withRides)
  const items = withRides(s.items, people);
  const startAt = out.legs.length;
  for (const person of people) walkLane(ctx, out, s, items.filter((i) => i.kind !== "place" || !i.who?.length || i.who.includes(person)), ghost, person);
  const mine = out.legs.splice(startAt);
  rideLabels(mine, items);
  out.legs.push(...mergeLanes(mine, people, items));
}

/** Numbered pins for a day's (or list's) stops. Stops the viewed person doesn't go to are faded and unnumbered. */
function stopPins(s: SectionInfo, focus: string | null, people: string[], viewing: string | undefined, chips: DayChip[]): Pin[] {
  const pins: Pin[] = [];
  // Navigation points are pinned but not numbered (absent from the labels)
  const labels = stopLabels(s.items, people, viewing, chips);
  for (const it of s.items) {
    if (it.kind !== "place" || isRideStop(it)) continue;
    const faded = !!viewing && !goesTo(it, viewing);
    if (it.lat != null && it.lng != null && (!focus || s.key === focus))
      pins.push({ id: it.id, lat: it.lat, lng: it.lng, color: faded ? FADED_PIN : s.color, label: faded ? "" : (labels.get(it.id) ?? ""), glyph: it.waypoint ? "waypoint" : undefined, name: it.name, image: it.image?.thumb, unsplash: it.image?.source === "unsplash" ? { name: it.image.authorName ?? "Unknown", author: it.image.author } : undefined });
  }
  if (!focus || s.key === focus) pins.push(...chipPins(chips, labels, s.color));
  return pins;
}

/**
 * A day's bookings on the map: each numbered booking's point, in the day's colour with its number. Bookings
 * with no number (or no point) get no pin here; bookingPins gives those the plain white one.
 */
function chipPins(chips: DayChip[], labels: Map<string, string>, color: string): Pin[] {
  const out: Pin[] = [];
  for (const c of chips) {
    const p = chipPin(c);
    const label = p && labels.get(p.id);
    if (p && label && !out.some((x) => x.id === p.id)) out.push({ id: p.id, lat: p.lat, lng: p.lng, color, label, name: p.name });
  }
  return out;
}

/** A section's stop numbers as its list shows them: a day's bookings numbered in with its stops. */
export function sectionLabels(state: TripState, s: SectionInfo, people: string[], viewing?: string): Map<string, string> {
  return stopLabels(s.items, people, viewing, s.kind === "day" && s.date ? dayChips(state.reservations, s.date) : []);
}

/** Grey pin for a stop one person's view leaves out. */
const FADED_PIN = "#5c6663";

/**
 * Bookings with a location get their own pins (one per booking, with its type's symbol). Cars are
 * pinned at both ends because pick-up and drop-off are often different places.
 */
function bookingPins(state: TripState, pins: Pin[]): Pin[] {
  const out: Pin[] = [];
  // Shared bookings come as one copy per traveller with the same title, so a name or id already taken is skipped
  const add = (p: Pin) => {
    if (![...pins, ...out].some((x) => x.id === p.id || (x.id.startsWith("res:") && x.name === p.name))) out.push(p);
  };
  for (const r of state.reservations) {
    if (r.type === "flight") continue;
    const glyph = RES_GLYPH[r.type];
    if (r.type === "car" && (r.fromAt || r.toAt)) {
      const { fromAt, toAt } = r;
      const sameSpot = carSameSpot(r);
      if (fromAt) add({ id: `res:${r.id}:pick`, lat: fromAt.lat, lng: fromAt.lng, color: "#e8ece9", label: "", glyph, name: `${sameSpot ? "Pick-up & drop-off" : "Pick-up"} · ${r.title}` });
      if (toAt && !sameSpot) add({ id: `res:${r.id}:drop`, lat: toAt.lat, lng: toAt.lng, color: "#e8ece9", label: "", glyph, name: `Drop-off · ${r.title}` });
    } else if (r.lat != null && r.lng != null) add({ id: `res:${r.id}`, lat: r.lat, lng: r.lng, color: "#e8ece9", label: "", glyph, name: r.title });
  }
  return out;
}

interface ItineraryParts {
  legs: Leg[];
  landings: Map<string, string>; // plan → when that day's flight lands (auto times start then)
  bookends: Map<string, { start?: Bookend; end?: Bookend }>; // plan → where the day starts/ends
}

export function buildItinerary(state: TripState, opts: { focus: string | null; airportDb: AirportDb | null; dayDraft: Record<string, string>; viewing?: string }) {
  const { focus, airportDb, viewing } = opts;
  const people = state.meta.travelers ?? [];
  const grouped = groupItems(state);
  const sections = buildSections(state, grouped, opts.dayDraft);
  const ctx = tripContext(state, airportDb);
  // ver: which plan a leg belongs to (the day's key or a draft section); ghost legs are for plans
  // not shown, routed only so Compare can total their travel
  const out: ItineraryParts = { legs: [], landings: new Map(), bookends: new Map() };
  const pins: Pin[] = [];
  for (const s of sections) {
    // A booking on two days (a hotel's check-in and check-out) is one pin: the first day's number and colour
    for (const p of stopPins(s, focus, people, viewing, s.kind === "day" && s.date ? dayChips(state.reservations, s.date) : []))
      if (!pins.some((q) => q.id === p.id)) pins.push(p);
    walkDay(ctx, out, s, false);
  }
  // The plans not shown (the day's plan while a draft is up, other drafts)
  for (const s of sections)
    for (const v of s.versions ?? []) {
      const ver = v.id ? draftSection(v.id) : s.key;
      if (ver !== s.writeKey) walkDay(ctx, out, { ...s, writeKey: ver, items: v.id ? (grouped.draftItems.get(ver) ?? []) : grouped.bySection.get(s.key)! }, true);
    }
  if (!focus) pins.push(...bookingPins(state, pins));
  return { sections, pins, legs: out.legs, landings: out.landings, bookends: out.bookends };
}

export type Itinerary = ReturnType<typeof buildItinerary>;

export function airportPins(state: TripState | null, view: Itinerary | null, airportDb: AirportDb | null, focus: string | null): { pins: Pin[]; arcs: Route[] } {
  const pins: Pin[] = [];
  const arcs: Route[] = [];
  if (!airportDb || !state || !view || focus) return { pins, arcs };
  const seenArc = new Set<string>();
  const dayColorOf = new Map(view.sections.filter((s) => s.kind === "day").map((s) => [s.date!, s.color]));
  for (const r of state.reservations) {
    const ends = flightAirports(r, airportDb);
    if (!ends) continue;
    for (const a of ends)
      if (!pins.some((p) => p.id === `apt:${a.code}`)) pins.push({ id: `apt:${a.code}`, lat: a.lat, lng: a.lng, color: "#e8ece9", label: a.code, glyph: "plane", name: `${a.name} (${a.code})` });
    const key = `${ends[0].code}-${ends[1].code}-${r.startDate ?? ""}`; // one arc per flight, not per passenger
    if (seenArc.has(key)) continue;
    seenArc.add(key);
    arcs.push({ color: dayColorOf.get(r.startDate ?? "") ?? "#9aa59f", coords: flightArc(ends[0], ends[1]), style: "arc" });
  }
  return { pins, arcs };
}

export function mapRoutes(legs: Itinerary["legs"], legResults: Map<string, LegState>, focus: string | null, viewing?: string): Route[] {
  return legs
    .filter((l) => !l.ghost && (!focus || l.section === focus) && visibleTo(l.who, viewing))
    .map((l) => {
      const r = legResults.get(l.req.key);
      if (typeof r === "object") {
        // Estimates follow the road on the map but stay dashed, so they read as approximate
        const style: Route["style"] = r.mode === "flight" || r.rough ? "dashed" : r.mode === "walk" ? "dotted" : "solid";
        return { color: l.color, coords: r.coords, style };
      }
      return { color: l.color, coords: [l.req.from, l.req.to], style: "dashed" as const };
    });
}

export function legsByPlan(legs: Itinerary["legs"], legResults: Map<string, LegState>, state?: TripState | null) {
  const m = new Map<string, Map<string, { mode: TravelMode; state?: LegState | undefined; from: [number, number]; to: [number, number]; label?: string; who?: string[]; buffer?: number }>>();
  const bufferOf = (l: Leg) => {
    if (!state) return undefined;
    const id = l.toId.replace(/#\d+$/, "");
    if (id === "end") return state.meta.legBuffers?.[l.section];
    if (id.startsWith("dep:")) return state.meta.legBuffers?.[`${l.section}|dep`];
    if (id.startsWith("res:")) return state.meta.legBuffers?.[`${l.section}|${id}`];
    return state.items.find((i) => i.id === id)?.travelBuffer;
  };
  for (const l of legs) {
    if (!m.has(l.ver)) m.set(l.ver, new Map());
    m.get(l.ver)!.set(l.toId, { mode: l.req.mode, state: legResults.get(l.req.key), from: l.req.from, to: l.req.to, label: l.label, who: l.who, buffer: bufferOf(l) });
  }
  return m;
}

export type PlanLegs = ReturnType<typeof legsByPlan>;

/**
 * `slots`: per plan, the bookings that sit between two stops (booking id → the stop it precedes).
 * Those blocks are applied right before that stop instead of by the time rule.
 */
export function withAutoTimes(view: Itinerary | null, state: TripState | null, autoOn: boolean, legsBySection: PlanLegs, slots?: Map<string, Map<string, string>>) {
  const info = new Map<string, { stay: number; isDefault: boolean; nextDay: boolean }>();
  if (!view || !state || !autoOn) return { sections: view?.sections ?? [], info };
  const sections = view.sections.map((s) => {
    if (s.kind !== "day") return s;
    const ver = s.writeKey ?? s.key;
    const between = slots?.get(ver);
    // A booking sits before the stop anchored to it (afterRes), even one without a map point (not in `between`)
    const blocks = fixedBlocks(state.reservations, s.date!).map((b) => {
      const sitsBefore = b.id && (between?.get(b.id) ?? s.items.find((it) => it.afterRes === b.id)?.id);
      return sitsBefore ? { ...b, beforeId: sitsBefore } : b;
    });
    // A stop anchored after tonight's check-in starts no earlier than the check-in time
    for (const it of s.items) {
      const h = it.afterRes ? state.reservations.find((r) => r.id === it.afterRes && r.type === "lodging" && r.startDate === s.date) : undefined;
      const t = h && hm(h.startTime);
      if (t) blocks.push({ start: +t.slice(0, 2) * 60 + +t.slice(3, 5), end: +t.slice(0, 2) * 60 + +t.slice(3, 5), id: h.id, beforeId: it.id });
    }
    const people = state.meta.travelers ?? [];
    const expanded = withRides(s.items, people);
    const t = autoTimes(expanded, legsBySection.get(ver), dayStartOf(state, s.date!, s.draftId) ?? DEFAULT_DAY_START, view.landings.get(ver), people, blocks);
    // The drop-offs and pick-ups get their times here too (the section's items stay the real stops)
    const rideTimes = new Map(
      expanded.filter((it) => isRideStop(it) && t.has(it.id)).map((it) => {
        const x = t.get(it.id)!;
        return [it.id, { startTime: x.start, endTime: x.end, rideWait: x.wait, rideLate: x.late }] as const;
      }),
    );
    return {
      ...s,
      rideTimes,
      items: s.items.map((it) => {
        const x = t.get(it.id);
        if (!x) return it;
        info.set(it.id, it.waypoint ? { stay: 0, isDefault: false, nextDay: x.nextDay } : { stay: it.stay ?? DEFAULT_STAY, isDefault: it.stay == null, nextDay: x.nextDay });
        return { ...it, startTime: x.start, endTime: x.end };
      }),
    };
  });
  return { sections, info };
}

export interface ViaResult {
  legs: Itinerary["legs"];
  /** `<plan>|<stop id>` of direct legs that a via route now replaces. */
  replaces: Set<string>;
  /** Per plan: booking id → the stop it sits before. */
  slots: Map<string, Map<string, string>>;
}

export const NO_VIA: ViaResult = { legs: [], replaces: new Set(), slots: new Map() };

const crowKm = (a: [number, number], b: [number, number]) =>
  Math.hypot((a[1] - b[1]) * 111.32, (a[0] - b[0]) * 111.32 * Math.cos((a[1] * Math.PI) / 180));
const isPinned = (it: Item) => it.kind === "place" && it.lat != null && it.lng != null;
const hm = (t?: string) => timeOf(t)?.slice(0, 5);

/**
 * A booking as a point on a day's route: `pid` is the leg id (`res:<pid>`), `at` the time it's
 * reached, `end` the time it's left. A restaurant / other sits at its pin; a car's pick-up is at
 * where it's collected (`fromAt`), its drop-off at where it's returned (`toAt`, pid `<id>:drop`).
 */
export interface BookingPoint {
  pid: string;
  r: Reservation;
  at: string;
  end?: string;
  lat: number;
  lng: number;
  title: string;
  /** A train's arrival: the pid of its departure. Nothing is routed into it (you're on the train). */
  rideFrom?: string;
}

/**
 * The day's booking points, sorted by time. Per-traveller copies are one point (the first copy's
 * id; the place of any copy that has one). Car drop-offs need a different day from the pick-up,
 * as the chips do.
 */
export function bookingPoints(reservations: Reservation[], date: string, anchored?: Set<string>): BookingPoint[] {
  type Cand = Omit<BookingPoint, "lat" | "lng"> & { kind: string; lat?: number; lng?: number };
  const cands: Cand[] = [];
  for (const r of reservations) {
    if (r.type === "car") {
      if (r.startDate === date && hm(r.startTime))
        cands.push({ pid: r.id, r, at: hm(r.startTime)!, title: `Pick up ${r.title}`, kind: "pick", lat: r.fromAt?.lat, lng: r.fromAt?.lng });
      if (r.endDate === date && r.endDate !== r.startDate && hm(r.endTime))
        cands.push({ pid: `${r.id}:drop`, r, at: hm(r.endTime)!, title: `Drop off ${r.title}`, kind: "drop", lat: r.toAt?.lat, lng: r.toAt?.lng });
    } else if (r.type === "train") {
      // Board at the departure station, get off at the arrival one: legs run to the first and from the second
      if (r.startDate === date && hm(r.startTime))
        cands.push({ pid: r.id, r, at: hm(r.startTime)!, title: r.title, kind: "dep", lat: r.fromAt?.lat, lng: r.fromAt?.lng });
      if ((r.endDate || r.startDate) === date && hm(r.endTime))
        cands.push({ pid: `${r.id}:arr`, r, at: hm(r.endTime)!, title: r.title, kind: "arr", rideFrom: r.id, lat: r.toAt?.lat, lng: r.toAt?.lng });
    } else if (r.type === "lodging" && r.startDate === date && anchored?.has(r.id)) {
      // A check-in with a stop anchored after it (check in, pop out, come back): the way out starts at the hotel
      cands.push({ pid: r.id, r, at: hm(r.startTime) ?? "15:00", title: r.title, kind: "", lat: r.lat, lng: r.lng });
    } else if ((r.type === "restaurant" || r.type === "other") && r.startDate === date && hm(r.startTime)) {
      cands.push({ pid: r.id, r, at: hm(r.startTime)!, end: hm(r.endTime), title: r.title, kind: "", lat: r.lat, lng: r.lng });
    }
  }
  const groups = new Map<string, Cand>();
  for (const c of cands) {
    const key = `${c.r.type}|${c.r.title}|${c.at}|${c.kind}`;
    const g = groups.get(key);
    if (!g) groups.set(key, c);
    else if (g.lat == null && c.lat != null) groups.set(key, { ...g, lat: c.lat, lng: c.lng });
  }
  return [...groups.values()]
    .filter((c): c is Cand & { lat: number; lng: number } => c.lat != null && c.lng != null)
    .map(({ kind: _kind, ...p }) => p)
    .sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * Booking points that sit between two pinned stops (from the times in `sections`):
 * the leg from the stop before into the point, and from the point on to the stop after, which
 * replaces the direct leg into that stop. Points in a row chain: stop → point 1 → point 2 → stop.
 */
export function viaLegs(sections: SectionInfo[], state: TripState, direct: Itinerary["legs"] = []): ViaResult {
  const out: ViaResult = { legs: [], replaces: new Set(), slots: new Map() };
  const defaultMode = (state.meta.travelMode ?? "drive") as TravelMode;
  for (const s of sections) {
    if (s.kind !== "day" || !s.date || s.items.some((i) => i.kind === "place" && i.who?.length)) continue;
    const ver = s.writeKey ?? s.key;
    const add = legAdder(s, out.legs, false, undefined);
    const points = bookingPoints(state.reservations, s.date, new Set(s.items.flatMap((i) => (i.afterRes ? [i.afterRes] : []))));
    // Each point's stop before and after, by where the slot falls among the day's stops
    const chains = new Map<string, { after?: Item; list: { p: BookingPoint; before?: Item }[] }>();
    const slotMap = new Map<string, string>();
    for (const p of points) {
      // A check-in sits where its anchored stop puts it, not by its time (as the list shows it)
      const i = slotFor(s.items, p.r.type === "lodging" ? undefined : p.at, p.r.id);
      const before = s.items.slice(0, i).filter(isPinned).at(-1);
      const after = s.items.slice(i).find(isPinned);
      const key = after?.id ?? "";
      const chain = chains.get(key) ?? { after, list: [] };
      chain.list.push({ p, before });
      chains.set(key, chain);
    }
    for (const { after, list } of chains.values()) {
      const first = list[0];
      // Before the first stop: from where the day starts (the hotel / arrival airport leg it takes over)
      // (a day with no stops: the leg to tonight's hotel, e.g. from the arrival airport)
      const opening = first.before ? undefined : direct.find((l) => l.ver === ver && l.toId === (after ? after.id : "end") && !l.who);
      let from: { ll: [number, number]; at?: string; label?: string; offTrain?: boolean } | undefined = first.before
        ? { ll: [first.before.lng!, first.before.lat!], at: first.before.endTime ?? first.before.startTime }
        : opening && { ll: opening.req.from, label: after ? opening.label : undefined };
      for (const { p } of list) {
        const to: [number, number] = [p.lng, p.lat];
        if (from && p.rideFrom) {
          // The ride itself, drawn on the map from station to station (the train card is its row in the plan)
          add(`res:${p.pid}`, from.ll, to, { mode: "transit", at: from.at ?? p.at, label: p.r.title });
        } else if (from) {
          // A counter in the terminal or next door (the rental desk at the airport): a short walk, still shown
          const km = crowKm(from.ll, to);
          // To or off a train you walk or take transit (no car to park at the station)
          const byTrain = from.offTrain || p.r.type === "train";
          const fallback = km < 0.4 ? "walk" : byTrain ? (km < 1.5 ? "walk" : "transit") : defaultMode;
          const mode = (state.meta.hotelLegModes?.[`${s.key}|res:${p.pid}`] ?? fallback) as TravelMode;
          add(`res:${p.pid}`, from.ll, to, { mode, at: from.at ?? p.at, label: from.label ?? `To ${p.r.title}` });
        }
        // Off the train: the next leg starts at the arrival station ("From Odawara")
        const label = p.rideFrom ? `From ${p.r.toAt?.q.split(",")[0] ?? p.r.title}` : undefined;
        if (after) slotMap.set(p.pid, after.id);
        from = { ll: to, at: p.end ?? p.at, label, offTrain: !!p.rideFrom };
      }
      if (after && from) {
        out.replaces.add(`${ver}|${after.id}`);
        add(after.id, from.ll, ll({ lat: after.lat!, lng: after.lng! }), { mode: after.travelMode ?? defaultMode, at: from.at, skipSamePoint: true });
      }
      // After the last stop: the way back to the hotel starts at the booking instead
      const evening = !after && from ? direct.find((l) => l.ver === ver && l.toId === "end" && !l.who) : undefined;
      if (evening && from) {
        out.replaces.add(`${ver}|end`);
        // "YYC to the hotel" now starts at the booking: "To the hotel"
        add("end", from.ll, evening.req.to, { mode: evening.req.mode, at: from.at, label: evening.label?.replace(/^[A-Z0-9]{3} to /, "To "), skipSamePoint: true });
      }
    }
    if (slotMap.size) out.slots.set(ver, slotMap);
  }
  return out;
}

/** The direct legs without the ones a via route replaces (people's own legs are kept), plus the via legs. */
export function mergeLegs(direct: Itinerary["legs"], via: ViaResult): Itinerary["legs"] {
  return [...direct.filter((l) => l.who || !via.replaces.has(`${l.ver}|${l.toId}`)), ...via.legs];
}

/** Pins (numbered stops + the hotel/airport its legs touch) and routes for one plan of a day. */
export function planMapData(view: Itinerary, extraPins: Pin[], legResults: Map<string, LegState>, ver: string, items: Item[], color: string, opts: { includeGhost: boolean; numberedPins: boolean; people: string[]; viewing?: string; chips?: DayChip[] }) {
  const legs = view.legs.filter((l) => l.ver === ver && (opts.includeGhost || !l.ghost) && visibleTo(l.who, opts.viewing));
  const routes = legs.map((l): Route => {
    const r = legResults.get(l.req.key);
    if (typeof r === "object") return { color: l.color, coords: r.coords, style: r.mode === "flight" || r.rough ? "dashed" : r.mode === "walk" ? "dotted" : "solid" };
    return { color: l.color, coords: [l.req.from, l.req.to], style: "dashed" };
  });
  // A hotel or airport pin that a leg starts or ends at
  const ends = legs.flatMap((l) => [l.req.from, l.req.to]);
  const atEnd = (x: Pin) => (x.id.startsWith("res:") || x.id.startsWith("apt:")) && ends.some(([lng, lat]) => Math.abs(lng - x.lng) + Math.abs(lat - x.lat) < 0.002);
  const pins: Pin[] = [];
  if (opts.numberedPins) {
    // Compare: the plan's stops numbered in order, then the hotel / airport its legs touch
    const chips = opts.chips ?? [];
    const labels = stopLabels(items, opts.people, undefined, chips);
    for (const it of items) {
      if (it.kind !== "place") continue;
      if (it.lat != null && it.lng != null) pins.push({ id: it.id, lat: it.lat, lng: it.lng, color, label: labels.get(it.id) ?? "", glyph: it.waypoint ? "waypoint" : undefined, name: it.name });
    }
    pins.push(...chipPins(chips, labels, color));
    for (const x of [...view.pins, ...extraPins]) if (atEnd(x) && !pins.some((q) => q.id === x.id)) pins.push(x);
  } else {
    // Travel mode: the day's existing pins (stops, hotel / airport pins at its legs)
    const ids = new Set(items.map((i) => i.id));
    pins.push(...[...view.pins, ...extraPins].filter((x) => ids.has(x.id) || atEnd(x)));
  }
  return { legs, pins, routes };
}
