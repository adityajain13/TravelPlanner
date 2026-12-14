import { useEffect, useMemo, useState } from "react";
import type { TripIndexRow } from "../../lib/db";
import { daysBetween } from "../../lib/dates";
import { loadTripStats } from "../../lib/tripStats";
import { statusOf } from "../../lib/tripStatus";
import { CountUp } from "../motion";

/** Days a trip counts: up to and including today while it's running, all of it once it's over. */
function daysCounted(t: TripIndexRow, today: string) {
  const last = t.startDate <= today && t.endDate > today ? today : t.endDate;
  return daysBetween(t.startDate, last).length;
}

const int = (n: number) => Math.round(n).toLocaleString();

/** Countries, days away, places and km across the user's finished or running trips, shown as a boarding-pass strip. */
export function TravelStats({ trips, today }: { trips: TripIndexRow[]; today: string }) {
  const counted = useMemo(
    () =>
      trips.filter(
        (t) => !t.owner && !t.shareToken && (statusOf(t.status, t.endDate, today) === "done" || (!!t.startDate && t.startDate <= today)),
      ),
    [trips, today],
  );
  const countries = new Set(counted.map((t) => t.countryCode || t.destination?.trim().toLowerCase()).filter(Boolean)).size;
  const days = counted.reduce((sum, t) => sum + daysCounted(t, today), 0);

  // Places and km open each trip, so they load once the page is idle
  const key = counted.map((t) => t.id).join(",");
  const [loaded, setLoaded] = useState<{ key: string; places: number; km: number } | null>(null);
  useEffect(() => {
    if (!key) return;
    const ids = key.split(",");
    let cancelled = false;
    const run = () =>
      void Promise.all(ids.map((id) => loadTripStats(id).catch(() => ({ places: 0, km: 0 })))).then((all) => {
        if (cancelled) return;
        setLoaded({ key, places: all.reduce((s, x) => s + x.places, 0), km: all.reduce((s, x) => s + x.km, 0) });
      });
    let handle: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if ("requestIdleCallback" in window) handle = window.requestIdleCallback(run, { timeout: 2000 });
    else timer = setTimeout(run, 500);
    return () => {
      cancelled = true;
      if (handle !== undefined) window.cancelIdleCallback(handle);
      clearTimeout(timer);
    };
  }, [key]);

  if (counted.length === 0) return null;
  const ready = loaded?.key === key;
  const cells: { label: string; value: number; format: (n: number) => string; pending?: boolean }[] = [
    { label: "Countries", value: countries, format: int },
    { label: "Days away", value: days, format: int },
    { label: "Places", value: ready ? loaded.places : 0, format: int, pending: !ready },
    { label: "Km", value: ready ? loaded.km : 0, format: int, pending: !ready },
  ];

  return (
    <section aria-label="Travel stats" className="mb-10 grid grid-cols-4 overflow-hidden rounded-2xl border border-line bg-surface/80">
      {cells.map((c) => (
        <div key={c.label} className="min-w-0 border-l border-dashed border-line px-2 py-3 first:border-l-0 sm:px-5 sm:py-4">
          <p className="truncate text-[10px] font-semibold tracking-wider text-muted uppercase sm:text-[11px] sm:tracking-widest">{c.label}</p>
          <p className="relative mt-1 font-display text-xl leading-none sm:text-2xl">
            <span className={c.pending ? "invisible" : ""}>
              <CountUp value={c.value} format={c.format} />
            </span>
            {c.pending && <span className="absolute inset-0 text-muted">–</span>}
          </p>
        </div>
      ))}
    </section>
  );
}
