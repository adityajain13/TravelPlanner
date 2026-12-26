import type { SnapItem, TripSnapshot } from "../../lib/snapshots";
import { localDestinations } from "../../lib/destinations";
import { distanceKm } from "../../lib/geocode";
import { dtf } from "../../lib/intl";
import { isSight } from "../../lib/sights";
import { cityOf, type CityHit } from "../../lib/tripCities";

/*
 * What's worth telling about how a trip changed. Most edits aren't: a "Himeji" placeholder swapped for the castle,
 * a konbini logged from a receipt, a start time nudged. The story is about sights: the ones added on the way,
 * skipped, or done on another day, and the places nobody planned to go.
 */

export interface Labels {
  /** "Day 6" for a trip day (counted from the trip's first day). */
  day(date: string): string;
  /** "Day 6 · Wed, Dec 3" */
  dayTitle(date: string): string;
  /** "Dec 3" */
  short(date: string): string;
}

const DAY_MS = 86_400_000;
const utc = (opts: Intl.DateTimeFormatOptions) => dtf(undefined, { ...opts, timeZone: "UTC" });

export function makeLabels(startDate: string | undefined): Labels {
  const base = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? Date.parse(`${startDate}T00:00:00Z`) : NaN;
  const dayNo = (date: string) => (Number.isNaN(base) ? 0 : Math.round((Date.parse(`${date}T00:00:00Z`) - base) / DAY_MS) + 1);
  const short = (date: string) => utc({ month: "short", day: "numeric" }).format(new Date(`${date}T00:00:00Z`));
  const long = (date: string) => utc({ weekday: "short", month: "short", day: "numeric" }).format(new Date(`${date}T00:00:00Z`));
  return {
    day: (date) => (dayNo(date) >= 1 ? `Day ${dayNo(date)}` : long(date)),
    dayTitle: (date) => (dayNo(date) >= 1 ? `Day ${dayNo(date)} · ${long(date)}` : long(date)),
    short,
  };
}

/** What the trip knows about a stop beyond the saved copy. */
export interface StopFacts {
  group?: string;
  priced?: boolean;
  /** A navigation point or a rest stop. */
  passing?: boolean;
}

export interface StoryStop {
  item: SnapItem;
  /** new: not in the plan. list: picked from an ideas list. moved: planned for another day (`from`). */
  how: "kept" | "new" | "list" | "moved";
  from?: string;
}

export interface StoryDay {
  date: string;
  stops: StoryStop[];
  /** Planned for this day and never done: sights, and whole cities. */
  skipped: SnapItem[];
  /** Food, shops, beds and getting around. */
  others: SnapItem[];
}

export interface Story {
  days: StoryDay[];
  /** Planned sights and cities, and how many of them happened. */
  planned: number;
  done: number;
  added: number;
  skipped: SnapItem[];
  moved: number;
  /** City placeholders in the plan, and the new places that took over from them. */
  filledCities: number;
  filledPlaces: number;
  /** Cities with new places, nowhere near anything planned. */
  detours: string[];
}

const CITY_TYPE = /^(?:city|town|village|municipality|locality|administrative|capital|hamlet)$/i;
const dayOf = (i: SnapItem) => (i.section.startsWith("day:") ? i.section.slice(4) : undefined);
const plain = (name: string) => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(",")[0].replace(/[-\s](?:city|shi)$/, "").trim();
const km = (a: SnapItem, b: SnapItem) => (a.lat == null || a.lng == null || b.lat == null || b.lng == null ? Infinity : distanceKm([a.lng, a.lat], [b.lng, b.lat]));

export function tellStory(before: TripSnapshot, after: TripSnapshot, facts: Map<string, StopFacts>, cities: CityHit[]): Story {
  const cityNames = new Set(cities.map((c) => plain(c.name)));
  // "Himeji", with nothing saying it's a city, still is one when you stopped at Himeji Castle or Himeji Station nearby.
  // Only for stops that were taken out: Akihabara stays a sight, whatever the shops there are called
  const stillThere = new Set(after.items.map((i) => i.id));
  const namesakes = after.items.filter((i) => dayOf(i) && i.kind === "place").map((i) => ({ i, name: ` ${plain(i.name)} ` }));
  const isNamed = (i: SnapItem) => {
    const n = plain(i.name);
    return !i.category && n.length > 2 && !stillThere.has(i.id) && namesakes.some((s) => s.i.id !== i.id && s.name.trim() !== n && s.name.includes(` ${n} `) && km(s.i, i) < 15);
  };
  const isCity = (i: SnapItem) => CITY_TYPE.test(i.category ?? "") || cityNames.has(plain(i.name)) || localDestinations(plain(i.name)).some((d) => plain(d.name) === plain(i.name)) || isNamed(i);
  const kindOf = (i: SnapItem): "city" | "sight" | "other" | "none" => {
    if (i.kind !== "place" || !i.name.trim()) return "none";
    if (isCity(i)) return "city";
    const f = facts.get(i.id);
    return !f?.passing && isSight({ name: i.name, type: i.category, priced: f?.priced, group: f?.group }) ? "sight" : "other";
  };
  const of = (items: SnapItem[], kind: string) => items.filter((i) => kindOf(i) === kind);

  const went = after.items.filter((i) => dayOf(i));
  const sights = of(went, "sight");
  const plannedSights = of(before.items, "sight");
  // The same place, even when it was deleted and added again
  const same = (a: SnapItem, b: SnapItem) => plain(a.name) === plain(b.name) || km(a, b) < 0.2;

  // Pair each sight with its plan: the same stop, then the same place on that day, on another day, on a list
  const pair = new Map<string, SnapItem>();
  const used = new Set<string>();
  const claim = (ok: (s: SnapItem, p: SnapItem) => boolean) => {
    for (const s of sights) {
      if (pair.has(s.id)) continue;
      const p = plannedSights.find((x) => !used.has(x.id) && ok(s, x));
      if (p) pair.set(s.id, p), used.add(p.id);
    }
  };
  claim((s, p) => s.id === p.id);
  claim((s, p) => s.section === p.section && same(s, p));
  claim((s, p) => !!dayOf(p) && same(s, p));
  claim((s, p) => same(s, p));

  const seen = (p: SnapItem) => used.has(p.id) || sights.some((s) => same(s, p));
  // A city happened if any stop at all was near it. One with no pin can't be judged, so it's left out
  const cityStubs = of(before.items, "city").filter((c) => dayOf(c) && c.lat != null);
  const reached = (c: SnapItem) => went.some((s) => km(s, c) < 15);

  const stopOf = (s: SnapItem): StoryStop => {
    const p = pair.get(s.id);
    // A second visit to a planned place isn't news
    if (!p) return { item: s, how: plannedSights.some((x) => dayOf(x) && same(s, x)) ? "kept" : "new" };
    const from = dayOf(p);
    if (!from) return { item: s, how: "list" };
    return from === dayOf(s) ? { item: s, how: "kept" } : { item: s, how: "moved", from };
  };

  const plannedDays = plannedSights.filter((p) => dayOf(p));
  const missed = [...plannedDays.filter((p) => !seen(p)), ...cityStubs.filter((c) => !reached(c))];
  // The same city or sight can be planned on several days: skipped once
  const skipped = missed.filter((p, i) => missed.findIndex((q) => same(p, q)) === i);

  const dates = new Set([...before.items, ...after.items].map(dayOf).filter((d): d is string => !!d));
  const days = [...dates].sort().map((date): StoryDay => {
    const here = went.filter((i) => dayOf(i) === date);
    return { date, stops: of(here, "sight").map(stopOf), skipped: skipped.filter((p) => dayOf(p) === date), others: of(here, "other") };
  });

  const fresh = days.flatMap((d) => d.stops).filter((s) => s.how === "new").map((s) => s.item);
  const stubs = cityStubs.filter((c, i) => reached(c) && cityStubs.findIndex((o) => same(o, c)) === i);
  const filled = stubs.map((c) => fresh.filter((s) => km(s, c) < 20)).filter((l) => l.length);
  const pins = before.items.filter((i) => i.lat != null);
  const detours = new Set<string>();
  // Without pins in the plan everything would look like a detour
  if (pins.length)
    for (const s of fresh) {
      const city = s.lat != null && !pins.some((p) => km(p, s) < 25) ? cityOf(s.lat, s.lng!, cities) : undefined;
      if (city) detours.add(city.name);
    }

  const planned = plannedDays.filter((p, i) => plannedDays.findIndex((q) => same(p, q)) === i).length + cityStubs.filter((c, i) => cityStubs.findIndex((o) => same(o, c)) === i).length;
  return {
    days,
    planned,
    done: planned - skipped.length,
    added: days.flatMap((d) => d.stops).filter((s) => s.how === "new" || s.how === "list").length,
    skipped,
    moved: days.flatMap((d) => d.stops).filter((s) => s.how === "moved").length,
    filledCities: filled.length,
    filledPlaces: new Set(filled.flat().map((s) => s.id)).size,
    detours: [...detours],
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One short line of a name: a long one would swamp the play bar. */
const brief = (name: string) => {
  const first = name.split("\n")[0].trim();
  return first.length > 40 ? `${first.slice(0, 40).trimEnd()}…` : first;
};

/** "A", "A and B", "A, B and 3 more" */
export function listNames(names: string[], max = 3): string {
  const all = names.map(brief);
  if (all.length > max) return `${all.slice(0, max - 1).join(", ")} and ${all.length - max + 1} more`;
  return all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}

/** Up to four one-liners, the most telling first. */
export function storyLines(s: Story, L: Labels): string[] {
  const out: string[] = [];
  if (s.detours.length) out.push(`Went off the plan to ${listNames(s.detours, 4)}`);
  if (s.skipped.length) out.push(`Never made it to ${listNames(s.skipped.map((i) => i.name), 4)}`);
  const top = s.days.map((d) => ({ date: d.date, n: d.stops.filter((x) => x.how === "new").length })).sort((a, b) => b.n - a.n)[0];
  if (top && top.n >= 2) out.push(`Most spontaneous: ${L.day(top.date)}, with ${plural(top.n, "place")} you hadn't planned`);
  if (s.filledCities) out.push(`${s.filledCities === 1 ? "A city" : `${s.filledCities} cities`} on the plan turned into ${plural(s.filledPlaces, "real place")}`);
  if (s.planned && !s.skipped.length) out.push(`Did everything you planned: all ${s.planned}`);
  if (!out.length) out.push(s.added || s.moved ? "Stuck close to the plan" : "Went exactly to plan");
  return out.slice(0, 4);
}

export interface Step {
  /** data-step values of the rows to light up; the first is scrolled to */
  targets: string[];
  caption: string;
}

/** The story day by day: what was new, what came from another day, what was skipped. */
export function playSteps(s: Story, L: Labels): Step[] {
  return s.days.flatMap((d) => {
    const day = L.day(d.date);
    const step = (stops: StoryStop[], say: (names: string) => string): Step[] =>
      stops.length ? [{ targets: stops.map((x) => `tl-${x.item.id}`), caption: `${day}: ${say(listNames(stops.map((x) => x.item.name)))}` }] : [];
    const froms = [...new Set(d.stops.flatMap((x) => (x.how === "moved" ? [x.from!] : [])))];
    return [
      ...step(d.stops.filter((x) => x.how === "new"), (n) => `added ${n}`),
      ...step(d.stops.filter((x) => x.how === "list"), (n) => `got to ${n}, from your list`),
      ...froms.flatMap((from) => step(d.stops.filter((x) => x.from === from), (n) => `${n}, planned for ${L.day(from)}`)),
      ...(d.skipped.length ? [{ targets: d.skipped.map((i) => `tl-gone-${i.id}`), caption: `${day}: skipped ${listNames(d.skipped.map((i) => i.name))}` }] : []),
    ];
  });
}
