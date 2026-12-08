import type { Item, Reservation } from "./trips";
import type { LegState } from "./routing";

/** Minutes a stop takes when no "how long" is set yet. */
export const DEFAULT_STAY = 60;
export const DEFAULT_DAY_START = "09:00";

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
};
const toHHMM = (min: number) => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const up5 = (min: number) => Math.ceil(min / 5 - 1e-9) * 5;

/**
 * Times worked out instead of typed (Settings → Stop times: Auto): the day starts at `start`
 * (or when the flight lands, if later), each stop's incoming route is added, arrival is rounded
 * up to the next 5 minutes, and the stop lasts its `stay`. Routes still loading count as 0 until
 * they arrive. Notes and checklists take no time.
 *
 * Stops only some people go to (each person's own home…) run on that person's own clock from
 * the day's start; a stop they go to together starts once the last of them gets there.
 * Timed bookings (`fixed`) are blocks: a stop that would arrive after one begins waits for it to end.
 *
 * A pick-up (a virtual stop from withRides) waits for the riders to finish the stop they're at:
 * the driver leaves when both are ready. `wait` is how long the driver waits; `late` how long the
 * riders wait for the driver. Both are then on the same clock again.
 */
export function autoTimes(
  items: Item[],
  legs: Map<string, { state?: LegState; who?: string[]; buffer?: number }> | undefined,
  start: string,
  landed?: string,
  people: string[] = [],
  fixed: FixedBlock[] = [],
) {
  const out = new Map<string, { start: string; end: string; nextDay: boolean; wait?: number; late?: number }>();
  let day = toMin(start);
  if (landed && /^\d{1,2}:\d{2}/.test(landed)) day = Math.max(day, toMin(landed));
  const split = people.length > 1 && items.some((i) => i.kind === "place" && i.who?.length);
  const lanes = split ? people : ["*"];
  const clock = new Map(lanes.map((p) => [p, day]));
  const legMin = (id: string, person: string) => {
    // The stop's legs: "<id>" and, when people come separately, "<id>#1"…; a leg with no names is everyone's
    for (const [k, l] of legs ?? []) {
      if (k !== id && !k.startsWith(`${id}#`)) continue;
      if (person !== "*" && l.who && !l.who.includes(person)) continue;
      const st = l.state;
      const route = typeof st === "object" && st.mode !== "flight" && st.duration ? st.duration / 60 : 0;
      return Math.max(0, route + (l.buffer ?? 0));
    }
    return 0;
  };
  // A booking between two stops waits for that stop (beforeId); the rest follow the time rule
  const stopBlocks = fixed.filter((b) => b.beforeId != null);
  const blocks = fixed.filter((b) => b.beforeId == null).sort((a, b) => a.start - b.start);
  let k = 0; // blocks are consumed in start order; each one is used once
  const blockLanes = (b: FixedBlock) => (split && b.who?.length ? b.who.filter((p) => clock.has(p)) : lanes);
  const wait = (b: FixedBlock) => {
    for (const p of blockLanes(b)) clock.set(p, Math.max(clock.get(p)!, b.end));
  };
  for (const it of items) {
    if (it.kind !== "place") continue;
    for (const b of stopBlocks) if (b.beforeId === it.id) wait(b);
    const own = split && it.who?.length ? it.who.filter((p) => clock.has(p)) : [];
    const going = own.length ? own : lanes;
    const arriveAt = () => up5(Math.max(...going.map((p) => clock.get(p)! + legMin(it.id, p))));
    let arrive = arriveAt();
    // Bookings that begin before we'd get here happen first: wait until each one ends
    for (; k < blocks.length && blocks[k].start <= arrive; k++) {
      wait(blocks[k]);
      arrive = arriveAt();
    }
    // A navigation point is passed through, not stayed at: no time, no number
    const stay = it.waypoint ? 0 : it.stay ?? DEFAULT_STAY;
    if (it.rideKind === "pick") {
      const x = items.find((s) => s.id === it.rideOf);
      const riders = (x?.who ?? []).filter((p) => clock.has(p));
      const ready = riders.length ? Math.max(...riders.map((p) => clock.get(p)!)) : arrive;
      const depart = Math.max(arrive, ready);
      for (const p of [...going, ...riders]) clock.set(p, depart);
      const gap = ready > arrive ? { wait: ready - arrive } : arrive > ready ? { late: arrive - ready } : {};
      out.set(it.id, { start: toHHMM(arrive), end: toHHMM(depart), nextDay: depart >= 1440, ...gap });
      continue;
    }
    const end = arrive + stay;
    out.set(it.id, { start: toHHMM(arrive), end: toHHMM(end), nextDay: end >= 1440 });
    for (const p of going) clock.set(p, end);
  }
  return out;
}

/** A booking with a set time that day (ticket, restaurant, train): auto times wait for it to end. */
export interface FixedBlock {
  start: number;
  end: number;
  who?: string[];
  /** The booking's id (the first copy's, for shared bookings). */
  id?: string;
  /** A booking between two stops: applied right before the stop with this id, not by the time rule. */
  beforeId?: string;
}

const BLOCK_DEFAULT: Partial<Record<Reservation["type"], number>> = { restaurant: 90, other: 60, train: 60 };

/** A car pick-up or drop-off takes a short block at its time. */
const CAR_BLOCK = 15;

/**
 * The day's timed bookings as blocks (minutes from midnight). One per booking: per-traveller copies are merged.
 * A car's pick-up is a block on its start day (id = the booking's id); its drop-off on its end day
 * (id `<id>:drop`, as bookingPoints names it), when that is a different day from the pick-up.
 */
export function fixedBlocks(reservations: Reservation[], date: string): FixedBlock[] {
  const merged = new Map<string, { start: number; end: number; who: Set<string>; everyone: boolean; id: string }>();
  for (const r of reservations) {
    const pts: { kind: string; id: string; start: number; end: number }[] = [];
    if (r.type === "car") {
      if (r.startDate === date && r.startTime) pts.push({ kind: "pick", id: r.id, start: toMin(r.startTime), end: toMin(r.startTime) + CAR_BLOCK });
      if (r.endDate === date && r.endDate !== r.startDate && r.endTime) pts.push({ kind: "drop", id: `${r.id}:drop`, start: toMin(r.endTime), end: toMin(r.endTime) + CAR_BLOCK });
    } else {
      const dflt = BLOCK_DEFAULT[r.type];
      if (dflt == null || r.startDate !== date || !r.startTime) continue;
      const start = toMin(r.startTime);
      const end = r.endTime && toMin(r.endTime) > start ? toMin(r.endTime) : start + dflt;
      pts.push({ kind: "", id: r.id, start, end });
    }
    for (const p of pts) {
      const key = `${r.type}|${r.title}|${p.kind}|${p.start}`;
      const m = merged.get(key) ?? { start: p.start, end: p.end, who: new Set<string>(), everyone: false, id: p.id };
      m.end = Math.max(m.end, p.end);
      if (r.traveler) m.who.add(r.traveler);
      else m.everyone = true;
      merged.set(key, m);
    }
  }
  return [...merged.values()]
    .map((m) => ({ start: m.start, end: m.end, id: m.id, ...(!m.everyone && m.who.size ? { who: [...m.who] } : {}) }))
    .sort((a, b) => a.start - b.start);
}

export const STAY_OPTIONS = [5, 10, 15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480];

export function fmtStay(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}

/** "1h30", "1.5h", "90", "90m", "2 h 15 min" → minutes (5-minute steps). */
export function parseStay(s: string): number | null {
  const t = s.trim().toLowerCase();
  if (!t) return null;
  let min: number | null = null;
  const hm = t.match(/^(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?$/);
  const hcolon = t.match(/^(\d+):(\d{2})$/);
  const m = t.match(/^(\d+)\s*(?:m|min|mins|minutes?)?$/);
  if (hm) min = parseFloat(hm[1]) * 60 + (hm[2] ? +hm[2] : 0);
  else if (hcolon) min = +hcolon[1] * 60 + +hcolon[2];
  else if (m) min = +m[1];
  if (min == null || !Number.isFinite(min) || min <= 0) return null;
  return Math.min(24 * 60, up5(min));
}
