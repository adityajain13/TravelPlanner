import { continentOf } from "../../lib/continents";
import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import type { TripIndexRow } from "../../lib/db";
import { loadTripStats } from "../../lib/tripStats";
import { tripCities, type CityHit } from "../../lib/tripCities";
import { placeEntries, useVisited } from "../../lib/visited";
import { statusOf } from "../../lib/tripStatus";
import { CountUp } from "../motion";
import { PlacesBeen } from "./PlacesBeen";

const int = (n: number) => Math.round(n).toLocaleString();

/** Continents, countries, cities and places across the user's finished or running trips, plus places added by hand. Boarding-pass strip. */
export function TravelStats({ trips, today }: { trips: TripIndexRow[]; today: string }) {
  const counted = useMemo(
    () =>
      trips.filter(
        (t) => !t.owner && !t.shareToken && (statusOf(t.status, t.endDate, today) === "done" || (!!t.startDate && t.startDate <= today)),
      ),
    [trips, today],
  );
  const { places: manual, add, remove } = useVisited();
  const [dialog, setDialog] = useState(false);

  // Places and cities open each trip, so they load once the page is idle
  const key = counted.map((t) => t.id).join(",");
  const [loaded, setLoaded] = useState<{
    key: string;
    places: number;
    km: number;
    cities: Record<string, CityHit[]>;
  } | null>(null);
  useEffect(() => {
    if (!key) return;
    const ids = key.split(",");
    let cancelled = false;
    const run = () =>
      void Promise.all(
        ids.map(async (id) => {
          const [st, cities] = await Promise.all([
            loadTripStats(id).catch(() => ({ places: 0, km: 0 })),
            tripCities(id).catch(() => [] as CityHit[]),
          ]);
          return { id, st, cities };
        }),
      ).then((all) => {
        if (cancelled) return;
        setLoaded({
          key,
          places: all.reduce((s, x) => s + x.st.places, 0),
          km: all.reduce((s, x) => s + x.st.km, 0),
          cities: Object.fromEntries(all.map((x) => [x.id, x.cities])),
        });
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

  const stats = loaded?.key === key ? loaded : null;
  const ready = !key || !!stats;

  const { countries, cities, places } = useMemo(
    () =>
      placeEntries({
        countries: counted.map((t) => ({ cc: t.countryCode, name: t.destination ?? "", trip: t.title })),
        cities: stats ? counted.flatMap((t) => (stats.cities[t.id] ?? []).map((c) => ({ ...c, trip: t.title }))) : [],
        manual,
      }),
    [counted, stats, manual],
  );

  if (counted.length === 0 && manual.length === 0) return null;

  // Biggest to smallest, left to right
  const continents = new Set(countries.map((c) => continentOf(c.cc)).filter(Boolean)).size;
  const cells: { label: string; value: number; pending?: boolean; open?: boolean; onClick?: () => void }[] = [
    { label: "Continents", value: continents },
    { label: "Countries", value: countries.length, onClick: () => setDialog(true), open: true },
    { label: "Cities", value: cities.length, pending: !ready, onClick: () => setDialog(true), open: true },
    // Pins on trip days, plus single places added by hand
    { label: "Places", value: (stats?.places ?? 0) + places.length, pending: !ready, onClick: () => setDialog(true), open: true },
  ];

  return (
    <>
      <section aria-label="Travel stats" className="mb-10 grid grid-cols-4 overflow-hidden rounded-2xl border border-line bg-surface/80">
        {cells.map((c) => {
          const inner = (
            <>
              <p className="truncate text-[10px] font-semibold tracking-wider text-muted uppercase sm:text-[11px] sm:tracking-widest">{c.label}</p>
              <p className="relative mt-1 font-display text-xl leading-none sm:text-2xl">
                <span className={c.pending ? "invisible" : ""}>
                  <CountUp value={c.value} format={int} />
                </span>
                {c.pending && <span className="absolute inset-0 text-muted">–</span>}
              </p>
              {c.open && <Plus aria-hidden className="absolute right-1.5 bottom-1.5 size-3 text-muted opacity-60 sm:right-2.5 sm:bottom-2.5" />}
            </>
          );
          return c.open ? (
            <button
              key={c.label}
              type="button"
              onClick={c.onClick}
              title={`${c.label}: see the list`}
              className="group relative min-w-0 border-l border-dashed border-line px-2 py-3 text-left first:border-l-0 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset focus-visible:outline-none sm:px-5 sm:py-4"
            >
              {inner}
            </button>
          ) : (
            <div key={c.label} className="relative min-w-0 border-l border-dashed border-line px-2 py-3 first:border-l-0 sm:px-5 sm:py-4">
              {inner}
            </div>
          );
        })}
      </section>
      {dialog && (
        <PlacesBeen
          countries={countries}
          cities={cities}
          places={places}
          empty={manual.length === 0}
          onAdd={add}
          onRemove={remove}
          onClose={() => setDialog(false)}
        />
      )}
    </>
  );
}
