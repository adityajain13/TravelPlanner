import type { SnapshotDiff } from "../../lib/snapshots";
import { dtf } from "../../lib/intl";

/* Pure helpers for the time-lapse screen: labels, the one-line story and the playback steps. */

export interface Labels {
  /** "Day 6" for a trip day (counted from the trip's first day), else the list's title. */
  section(section: string): string;
  /** "Day 6 · Wed, Dec 3" */
  dayTitle(date: string): string;
  /** "Dec 3" */
  short(date: string): string;
}

const DAY_MS = 86_400_000;
const utc = (opts: Intl.DateTimeFormatOptions) => dtf(undefined, { ...opts, timeZone: "UTC" });

export function makeLabels(startDate: string | undefined, listTitles: Map<string, string>): Labels {
  const base = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? Date.parse(`${startDate}T00:00:00Z`) : NaN;
  const dayNo = (date: string) => (Number.isNaN(base) ? 0 : Math.round((Date.parse(`${date}T00:00:00Z`) - base) / DAY_MS) + 1);
  const short = (date: string) => utc({ month: "short", day: "numeric" }).format(new Date(`${date}T00:00:00Z`));
  const long = (date: string) => utc({ weekday: "short", month: "short", day: "numeric" }).format(new Date(`${date}T00:00:00Z`));
  return {
    section(section) {
      if (section.startsWith("day:")) {
        const date = section.slice(4);
        const n = dayNo(date);
        return n >= 1 ? `Day ${n}` : long(date);
      }
      return listTitles.get(section) ?? "Deleted list";
    },
    dayTitle(date) {
      const n = dayNo(date);
      return n >= 1 ? `Day ${n} · ${long(date)}` : long(date);
    },
    short,
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Up to three one-liners picked from the data. */
export function storyLines(diff: SnapshotDiff, L: Labels): string[] {
  const out: string[] = [];
  const reshuffled = diff.days.filter((d) => d.changes > 0).sort((x, y) => y.changes - x.changes)[0];
  if (reshuffled && reshuffled.changes >= 2) out.push(`Most reshuffled day: ${L.section(`day:${reshuffled.date}`)} (${plural(reshuffled.changes, "change")})`);

  const added = new Set(diff.added.map((i) => i.id));
  const busiest = diff.days
    .map((d) => ({ date: d.date, n: d.after.filter((i) => added.has(i.id)).length }))
    .sort((x, y) => y.n - x.n)[0];
  if (busiest && busiest.n >= 2) out.push(`Biggest add: ${busiest.n} new stops on ${L.short(busiest.date)}`);

  if (diff.total > 0) {
    out.push(
      diff.kept === diff.total
        ? `Kept the whole plan: all ${diff.total} stops untouched`
        : `Kept the plan: ${diff.kept} of ${diff.total} stops untouched`,
    );
  }
  if (!out.length) out.push("Nothing has changed since the plan was saved");
  return out.slice(0, 3);
}

export interface Step {
  /** data-step value of the row to show */
  target: string;
  caption: string;
}

/** Every change, in trip order, as one step each (a moved stop is shown where it landed). */
export function playSteps(diff: SnapshotDiff, L: Labels): Step[] {
  const added = new Set(diff.added.map((i) => i.id));
  const removed = new Set(diff.removed.map((i) => i.id));
  const moved = new Map(diff.moved.map((m) => [m.id, m]));
  const retimed = new Map(diff.retimed.map((r) => [r.id, r]));
  const renamed = new Map(diff.renamed.map((r) => [r.id, r]));
  // Captions name things in one short line (a long note would swamp the play bar)
  const short = (name: string) => {
    const first = name.split("\n")[0].trim();
    return first.length > 48 || first !== name.trim() ? `${first.slice(0, 48).trimEnd()}…` : first;
  };
  const steps: Step[] = [];
  const sections = [
    ...diff.days.map((d) => ({ section: `day:${d.date}`, before: d.before, after: d.after })),
    ...diff.lists.map((l) => ({ section: l.section, before: l.before, after: l.after })),
  ];

  for (const sec of sections) {
    const where = L.section(sec.section);
    for (const i of sec.after) {
      const m = moved.get(i.id);
      const r = retimed.get(i.id);
      const rn = renamed.get(i.id);
      let caption: string | undefined;
      if (added.has(i.id)) caption = `Added ${short(i.name)} to ${where}`;
      else if (m) caption = `Moved ${short(i.name)} from ${L.section(m.from)} to ${where}`;
      else if (r) caption = `Retimed ${short(i.name)} to ${r.to.startTime ?? "no set time"}`;
      else if (rn) caption = `Renamed ${short(rn.from)} to ${short(rn.to)}`;
      if (caption) steps.push({ target: `tl-${i.id}`, caption });
    }
    for (const i of sec.before) if (removed.has(i.id)) steps.push({ target: `tl-gone-${i.id}`, caption: `Dropped ${short(i.name)} from ${where}` });
  }
  return steps;
}
