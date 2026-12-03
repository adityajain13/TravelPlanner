import type { Item } from "./trips";

// Where a receipt's stop goes in its day. Pure: no React, no Yjs.

/** The times the plan shows, per item id (auto times included). */
/** Per stop: the times the plan shows and its pin number on that day. */
export type PlanTimes = Map<string, { start?: string; end?: string; label?: string }>;

/** "HH:MM" from a time string ("9:05", "09:05:00"), else undefined. */
export function clockOf(t?: string): string | undefined {
  const m = t?.match(/^(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : undefined;
}

/** Great-circle distance in km between two [lng, lat] points. */
function km(a: [number, number], b: [number, number]) {
  const R = 6371;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLng = ((b[0] - a[0]) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a[1] * Math.PI) / 180) *
      Math.cos((b[1] * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/**
 * The index in `day` (the day's items in plan order, notes included, so it can be passed straight
 * to addPlace) where a receipt's stop belongs.
 *
 * 1. Time: after the last stop whose start is at or before the receipt time (a receipt is printed
 *    at the end of a visit). Stops without a time are skipped. If every timed stop starts later,
 *    it goes before the first timed stop.
 * 2. Otherwise, with a pin: the cheapest insertion among the stops that have coordinates, i.e. the
 *    position that adds the least straight-line distance to the route.
 * 3. Otherwise: the end of the day.
 */
export function bestIndex(
  day: Item[],
  times: PlanTimes,
  at: { time?: string; lat?: number; lng?: number },
): number {
  const n = day.length;

  const time = clockOf(at.time);
  if (time) {
    let last = -1;
    let first = -1;
    day.forEach((it, i) => {
      const start =
        it.kind === "place" && !it.waypoint
          ? clockOf(times.get(it.id)?.start)
          : undefined;
      if (!start) return;
      if (first < 0) first = i;
      if (start <= time) last = i;
    });
    if (first >= 0) return last >= 0 ? last + 1 : first;
  }

  if (at.lat != null && at.lng != null) {
    const p: [number, number] = [at.lng, at.lat];
    const pinned = day.flatMap((it, i) =>
      it.kind === "place" && it.lat != null && it.lng != null
        ? [{ i, ll: [it.lng, it.lat] as [number, number] }]
        : [],
    );
    if (pinned.length) {
      // Candidate k = insert before day[k]. Its neighbours are the nearest pinned stops either side.
      // Ties go to the later position.
      let best = n;
      let bestCost = Infinity;
      for (let k = 0; k <= n; k++) {
        const prev = pinned.filter((x) => x.i < k).at(-1);
        const next = pinned.find((x) => x.i >= k);
        const cost =
          prev && next
            ? km(prev.ll, p) + km(p, next.ll) - km(prev.ll, next.ll)
            : prev
              ? km(prev.ll, p)
              : next
                ? km(p, next.ll)
                : 0;
        if (cost <= bestCost) {
          bestCost = cost;
          best = k;
        }
      }
      return best;
    }
  }

  return n;
}
