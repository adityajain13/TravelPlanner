import { useEffect, useMemo } from "react";
import type { SectionInfo } from "../components/Section";
import { dayMap, loadSavedMaps, readyMap, shareLeftovers } from "../lib/dayMaps";
import { dayCardOf } from "../lib/overview";
import type { LegState, TravelMode } from "../lib/routing";
import type { Theme } from "../lib/theme";

type Legs = Map<string, Map<string, { mode: TravelMode; state?: LegState }>>;
type Points = [number, number][];

const SETTLE_MS = 2500; // the plan's routes and times shift for a moment after opening, and while editing
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits for a quiet moment with the page on screen (a hidden page doesn't draw maps). */
async function quiet() {
  while (document.hidden) await pause(1000);
  await new Promise<void>((r) => (window.requestIdleCallback ? window.requestIdleCallback(() => r(), { timeout: 2000 }) : setTimeout(r, 200)));
}

/**
 * Gets the overview's day maps ready while the trip is open, so the overview opens with them in place.
 * Saved ones load straight away; the rest are drawn one by one in the background and saved with the trip.
 */
export function useDayMaps({ tripId, sections, legs, theme, canSave, draw }: { tripId?: string; sections?: SectionInfo[]; legs: Legs; theme: Theme; canSave: boolean; draw: boolean }) {
  // [points, routes known]: a day still looking for a route can change shape, so it isn't drawn yet
  const sig = useMemo(
    () =>
      JSON.stringify(
        (sections ?? []).flatMap((s) => {
          if (s.kind !== "day") return [];
          const own = legs.get(s.writeKey ?? s.key);
          const { frame: points } = dayCardOf(s, own);
          return points.length ? [[points, [...(own?.values() ?? [])].every((l) => l.state && l.state !== "loading")]] : [];
        }),
      ),
    [sections, legs],
  );

  useEffect(() => {
    if (!tripId) return;
    const days = JSON.parse(sig) as [Points, boolean][];
    if (!days.length) return;
    let alive = true;
    const timer = setTimeout(async () => {
      await loadSavedMaps(tripId, days.map(([p]) => p), theme);
      if (!alive || !draw) return;
      await pause(SETTLE_MS);
      for (const [points, settled] of days) {
        if (!settled || readyMap(points, theme)) continue;
        await quiet();
        if (!alive || !navigator.onLine) return;
        await dayMap(tripId, points, theme, canSave);
        if (!alive) return;
      }
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [tripId, sig, theme, canSave, draw]);

  useEffect(() => {
    if (!tripId || !canSave) return;
    const t = setTimeout(() => void shareLeftovers(tripId).catch(() => undefined), 5000);
    return () => clearTimeout(t);
  }, [tripId, canSave]);
}
