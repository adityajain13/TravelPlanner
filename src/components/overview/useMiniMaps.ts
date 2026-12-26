import { useEffect, useState } from "react";
import { dayMap, loadSavedMaps, readyMap } from "../../lib/dayMaps";
import type { MiniMap } from "../../lib/miniMaps";
import type { Theme } from "../../lib/theme";

type DayInput = { key: string; points: [number, number][] };

/**
 * Each day's map, keyed by the day's key. Maps the trip already has are there from the first render;
 * any others show up as they're drawn. Looked up by the day's points, so a changed day never shows its old picture.
 */
export function useMiniMaps(days: DayInput[], theme: Theme, tripId: string, canSave: boolean): Map<string, MiniMap> {
  // The serialized input is the effect's only dependency on the days, so it reruns exactly when one changes
  const sig = JSON.stringify(days.map((d) => d.points));
  const [, redraw] = useState(0);

  useEffect(() => {
    let alive = true;
    const all = (JSON.parse(sig) as DayInput["points"][]).filter((p) => p.length);
    void (async () => {
      await loadSavedMaps(tripId, all, theme);
      if (!alive) return;
      redraw((n) => n + 1);
      // One at a time: they share one hidden map anyway
      for (const points of all) {
        if (readyMap(points, theme)) continue;
        await dayMap(tripId, points, theme, canSave);
        if (!alive) return;
        redraw((n) => n + 1);
      }
    })();
    return () => {
      alive = false;
    };
  }, [sig, theme, tripId, canSave]);

  return new Map(days.flatMap((d) => {
    const m = readyMap(d.points, theme);
    return m ? [[d.key, m] as const] : [];
  }));
}
