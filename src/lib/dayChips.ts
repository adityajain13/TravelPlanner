import { airportsNow, flightAirports, localToUtc, travelInstant } from "./airports";
import { sortReservations, type Item, type Reservation } from "./trips";

/**
 * Chips for the bookings touching a day, in the order they happen: by the time of *that* event
 * (a flight's arrival uses its arrival time). Check-outs open the day and check-ins close it
 * (you check in after the travel that gets you there), "staying at" comes first.
 */
export interface DayChip {
  r: Reservation;
  label: string;
  at: string;
  /** The event's clock time, when known (slots the chip between stops). */
  time?: string;
  /** What happens: "Departs", "Check-in"… (the card view shows it under the title). */
  verb: string;
  /** Clock time to show on the card (check-in/out included). */
  clock?: string;
  people?: number;
  /** Every traveller's copy of this booking (one card for all; their notes, e.g. seats, listed). */
  copies?: Reservation[];
}

export function dayChips(reservations: Reservation[], date: string) {
  // time: the event's real clock time, when known (used to slot the chip between stops)
  const chips: DayChip[] = [];
  for (const r of sortReservations(reservations)) {
    const s = r.startDate;
    const e = r.endDate;
    const t = (x?: string) => (x ? ` ${x}` : "");
    const at = (x?: string, fallback = "12:00") => x ?? fallback;
    switch (r.type) {
      case "flight":
      case "train":
        if (s === date) chips.push({ r, label: `${r.title} departs${t(r.startTime)}`, at: at(r.startTime), time: r.startTime, verb: "Departs", clock: r.startTime });
        if (e === date && e !== s) chips.push({ r, label: `${r.title} arrives${t(r.endTime)}`, at: at(r.endTime), time: r.endTime, verb: "Arrives", clock: r.endTime });
        break;
      case "lodging":
        if (s === date) chips.push({ r, label: `Check-in ${r.title}${t(r.startTime)}`, at: "~2" + at(r.startTime), verb: "Check-in", clock: r.startTime });
        else if (e === date) chips.push({ r, label: `Check-out ${r.title}${t(r.endTime)}`, at: "!" + at(r.endTime, "10:00"), verb: "Check-out", clock: r.endTime });
        else if (s && e && s < date && date < e) chips.push({ r, label: `Staying at ${r.title}`, at: "!", verb: "Staying" });
        break;
      case "car":
        if (s === date) chips.push({ r, label: `Pick up ${r.title}${t(r.startTime)}`, at: at(r.startTime), time: r.startTime, verb: "Pick up", clock: r.startTime });
        if (e === date && e !== s) chips.push({ r, label: `Drop off ${r.title}${t(r.endTime)}`, at: at(r.endTime), time: r.endTime, verb: "Drop off", clock: r.endTime });
        break;
      default:
        if (s === date) chips.push({ r, label: `${r.title}${t(r.startTime)}`, at: at(r.startTime), time: r.startTime, verb: r.type === "restaurant" ? "Reservation" : "Booking", clock: r.startTime });
    }
  }
  // "!" sorts before digits (morning hotel), "~" after them (evening check-in)
  // Real instants where time zones differ: a flight's own airports; other bookings that day use the
  // zone of the day's first flight airport (Tokyo 18:30 → Calgary 12:30 lands before Calgary 14:30 leaves)
  const db = airportsNow();
  const inst = new Map<(typeof chips)[number], number>();
  let dayZone: { tz?: string; lng: number } | undefined;
  for (const c of chips) {
    if (!["flight", "train", "car"].includes(c.r.type)) continue;
    const dep = c.r.startDate === date && !/ arrives| Drop off/.test(" " + c.label);
    const ms = travelInstant(c.r, dep ? "dep" : "arr");
    if (ms != null) inst.set(c, ms);
    const ends = c.r.type === "flight" && db ? flightAirports(c.r, db) : null;
    const here = ends ? ends[dep ? 0 : 1] : dep ? c.r.fromAt : c.r.toAt;
    if (here && !dayZone) dayZone = here;
  }
  if (dayZone) for (const c of chips) if (!inst.has(c) && !/^[!~]/.test(c.at)) inst.set(c, localToUtc(date, c.time ?? c.at, dayZone));
  const rank = (c: (typeof chips)[number]) => (c.at.startsWith("!") ? 0 : c.at.startsWith("~") ? 2 : 1);
  chips.sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const x = inst.get(a);
    const y = inst.get(b);
    if (x != null && y != null && x !== y) return x - y;
    return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; // plain code-point order (localeCompare ignores "!"/"~")
  });
  // One chip per booking when several travellers each have their own copy
  const merged: DayChip[] = [];
  const copies = new Map<string, Reservation[]>();
  for (const c of chips) copies.set(c.label, [...(copies.get(c.label) ?? []), c.r]);
  const seen = new Set<string>();
  for (const c of chips) {
    if (seen.has(c.label)) continue;
    seen.add(c.label);
    const all = copies.get(c.label)!;
    merged.push(all.length > 1 ? { ...c, label: `${c.label} · ${all.length} people`, people: all.length, copies: all } : { ...c, copies: all });
  }
  return merged;
}

/* ---- Map pins for bookings ---- */

/** A booking's point on the map: the id and name the pin gets. */
export interface BookingPin {
  id: string;
  lat: number;
  lng: number;
  name: string;
}

const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  Math.hypot((a.lat - b.lat) * 111_000, (a.lng - b.lng) * 111_000 * Math.cos((a.lat * Math.PI) / 180));

/** A car's pick-up and drop-off are the same spot (one pin serves both). */
export const carSameSpot = (r: Reservation) => !!r.fromAt && !!r.toAt && metres(r.fromAt, r.toAt) < 200;

/**
 * The map pin a booking chip sits on (ids as bookingPins makes them: `res:<id>`, a car's
 * `res:<id>:pick` or `:drop`). Undefined when there's no point to pin: flights and trains aren't
 * pinned, and a drop-off at the pick-up spot shares the pick-up pin.
 */
export function chipPin(c: DayChip): BookingPin | undefined {
  for (const r of c.copies ?? [c.r]) {
    const p = pinOf(r, c.verb);
    if (p) return p;
  }
  return undefined;
}

function pinOf(r: Reservation, verb: string): BookingPin | undefined {
  if (r.type === "flight" || r.type === "train") return undefined;
  if (r.type === "car" && (r.fromAt || r.toAt)) {
    const same = carSameSpot(r);
    if (verb === "Drop off" && !same) return r.toAt ? { id: `res:${r.id}:drop`, lat: r.toAt.lat, lng: r.toAt.lng, name: `Drop-off · ${r.title}` } : undefined;
    return r.fromAt ? { id: `res:${r.id}:pick`, lat: r.fromAt.lat, lng: r.fromAt.lng, name: `${same ? "Pick-up & drop-off" : "Pick-up"} · ${r.title}` } : undefined;
  }
  return r.lat != null && r.lng != null ? { id: `res:${r.id}`, lat: r.lat, lng: r.lng, name: r.title } : undefined;
}

/** A booking chip that gets a stop number: a point on the map, and not a night's stay (no moment in the day). */
export const numberedChip = (c: DayChip) => c.verb !== "Staying" && !!chipPin(c);

/* ---- Where the bookings sit among a day's stops ---- */

export const hhmm = (t?: string) => (t && /^\d{1,2}:\d{2}/.test(t) ? t.padStart(5, "0").slice(0, 5) : undefined);
/** A stop's place in the day: its start time, else its end ("until 3:00"). */
export const stopTime = (it: Item) => hhmm(it.startTime) ?? hhmm(it.endTime);
/** A clock time in minutes past midnight. */
export const toMin = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);

/**
 * Each stop's time in minutes from the day's midnight, carrying on past midnight: a stop at 00:30
 * after one at 21:25 is the next morning (24:30), not the start of the day. A drop of over 6 hours
 * counts as rolling over; smaller ones are just stops typed out of order.
 */
function dayClock(items: Item[]): (number | null)[] {
  let last: number | null = null;
  let carry = 0;
  return items.map((it) => {
    const t = stopTime(it);
    if (!t) return null;
    let m = toMin(t) + carry;
    if (last != null && last - m > 6 * 60) (carry += 1440), (m += 1440);
    last = m;
    return m;
  });
}

/**
 * Where each booking chip sits among the day's stops (index = before that stop; items.length =
 * after the last). Timed bookings go after the last stop at or before their time, so a 07:30
 * flight follows a stop you leave at 03:00. "Staying at"/check-outs open the day, check-ins close
 * it, and with no timed stops at all everything stays at the top as before.
 *
 * `resId` is the booking's id: a stop anchored to it (`afterRes`) sits after it, so the booking
 * goes right before that stop, even when its time would put it later. Without a time, the anchor alone places it.
 */
export function slotFor(items: Item[], t?: string, resId?: string): number {
  let anchor = resId ? items.findIndex((it) => it.afterRes === resId) : -1;
  // Notes and checklists belong with the stop after them, so the booking goes above them too
  while (anchor > 0 && items[anchor - 1].kind !== "place") anchor--;
  const at = hhmm(t);
  if (!at) return anchor >= 0 ? anchor : 0;
  const times = dayClock(items);
  const atMin = toMin(at);
  let i = 0;
  times.forEach((x, k) => x != null && x <= atMin && (i = k + 1));
  if (i === 0) {
    const next = times.findIndex((x) => x != null && x > atMin);
    i = next < 0 ? items.length : next;
    // Notes and checklists belong with the stop after them (a link about it, what to bring), so the
    // booking goes above them, as it already does after a timed stop
    while (i > 0 && items[i - 1].kind !== "place") i--;
  }
  return anchor >= 0 ? Math.min(i, anchor) : i;
}

/** The chips by slot: the key is the index of the stop each sits before (items.length = after the last), in chip order. */
export function placeChips<C extends { at?: string; time?: string; r?: { id: string } }>(chips: C[], items: Item[]): Map<number, C[]> {
  const at = new Map<number, C[]>();
  const add = (i: number, c: C) => at.set(i, [...(at.get(i) ?? []), c]);
  const anyTimed = items.some((it) => stopTime(it));
  for (const c of chips) {
    const t = hhmm(c.time);
    const rid = c.r?.id;
    // A stop anchored to the booking puts it right before that stop (an evening check-in too: check in, then go out)
    if (rid && !c.at?.startsWith("!") && items.some((it) => it.afterRes === rid)) add(slotFor(items, c.time, rid), c);
    else if (c.at?.startsWith("~") && items.length) add(items.length, c);
    else if (!t || !anyTimed || c.at?.startsWith("!")) add(0, c);
    else add(slotFor(items, t), c);
  }
  return at;
}
