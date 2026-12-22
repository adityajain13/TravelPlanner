import { continentOf } from "../../lib/continents";
import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import type { TripIndexRow } from "../../lib/db";
import { loadTripPlaces, type TripPlace } from "../../lib/tripStats";
import { cityOf, tripCities, tripCitiesQuick, type CityHit } from "../../lib/tripCities";
import { placeEntries, useVisited } from "../../lib/visited";
import { statusOf } from "../../lib/tripStatus";
import { CountUp } from "../motion";
import { CityDots } from "./CityDots";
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
  // Places (from the trips on this device) come back fast; cities need a map lookup per area, so they
  // load separately and fill in trip by trip, and never hold the places count up
  const [placesLoaded, setPlacesLoaded] = useState<{ key: string; places: Record<string, TripPlace[]> } | null>(null);
  const [citiesLoaded, setCitiesLoaded] = useState<{ key: string; cities: Record<string, CityHit[]>; done: boolean } | null>(null);
  useEffect(() => {
    if (!key) return;
    const ids = key.split(",");
    let cancelled = false;
    const run = () => {
      void Promise.all(ids.map((id) => loadTripPlaces(id).catch(() => [] as TripPlace[]))).then((all) => {
        if (!cancelled) setPlacesLoaded({ key, places: Object.fromEntries(ids.map((id, i) => [id, all[i]])) });
      });
      // Offline estimate first, so Cities never waits on the map service; then the real lookups replace it trip by trip
      const found: Record<string, CityHit[]> = {};
      void Promise.all(ids.map((id) => tripCitiesQuick(id).catch(() => [] as CityHit[]))).then((quick) => {
        if (cancelled) return;
        ids.forEach((id, i) => (found[id] ??= quick[i]));
        setCitiesLoaded({ key, cities: { ...found }, done: false });
      });
      // The server works out each trip's cities from the trip itself (a few calls when there's a lot to look up);
      // if it can't be reached (offline), this device looks them up instead
      void (async () => {
        try {
          for (let round = 0; round < 12 && !cancelled; round++) {
            const res = await fetch(`/travelplanner/api/visited/cities?trips=${encodeURIComponent(ids.join(","))}`, { credentials: "same-origin" });
            if (!res.ok) throw new Error(`cities ${res.status}`);
            const j = (await res.json()) as { cities: Record<string, CityHit[]>; complete: boolean };
            for (const [id, list] of Object.entries(j.cities)) if (list.length || !found[id]?.length) found[id] = list;
            if (!cancelled) setCitiesLoaded({ key, cities: { ...found }, done: j.complete });
            if (j.complete) return;
          }
        } catch {
          await Promise.all(
            ids.map((id) =>
              tripCities(id)
                .catch(() => [] as CityHit[])
                .then((c) => {
                  if (c.length || !found[id]?.length) found[id] = c;
                  if (!cancelled) setCitiesLoaded({ key, cities: { ...found }, done: false });
                }),
            ),
          );
          if (!cancelled) setCitiesLoaded({ key, cities: { ...found }, done: true });
        }
      })();
    };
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

  const tripPlaces = placesLoaded?.key === key ? placesLoaded.places : null;
  const tripCityLists = citiesLoaded?.key === key ? citiesLoaded.cities : null;

  const { countries, cities, places } = useMemo(
    () =>
      placeEntries({
        countries: counted.map((t) => ({ cc: t.countryCode, name: t.destination ?? "", trip: t.title })),
        cities: tripCityLists ? counted.flatMap((t) => (tripCityLists[t.id] ?? []).map((c) => ({ ...c, trip: t.title }))) : [],
        places: tripPlaces
          ? counted.flatMap((t) =>
              (tripPlaces[t.id] ?? []).map((p) => {
                const city = cityOf(p.lat, p.lng, tripCityLists?.[t.id] ?? []);
                return { ...p, city: city?.name, cc: city?.cc ?? t.countryCode, trip: t.title };
              }),
            )
          : [],
        manual,
      }),
    [counted, tripCityLists, tripPlaces, manual],
  );

  if (counted.length === 0 && manual.length === 0) return null;

  // Biggest to smallest, left to right
  const continents = new Set(countries.map((c) => continentOf(c.cc)).filter(Boolean)).size;
  const cells: { label: string; value: number; pending?: boolean; open?: boolean; onClick?: () => void }[] = [
    { label: "Continents", value: continents },
    { label: "Countries", value: countries.length, onClick: () => setDialog(true), open: true },
    { label: "Cities", value: cities.length, pending: !!key && !tripCityLists && cities.length === 0, onClick: () => setDialog(true), open: true },
    // Sights and the like on trip days (no shops, meals or hotels), plus single places added by hand; the same spot on several days counts once
    { label: "Places", value: places.length, pending: !!key && !tripPlaces, onClick: () => setDialog(true), open: true },
  ];

  return (
    <>
      <CityDots cities={cities} />
      <section aria-label="Travel stats" className="mb-10 grid grid-cols-4 overflow-hidden rounded-2xl border border-line bg-surface">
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
          hidden={manual.filter((p) => p.kind === "hidden")}
          empty={!manual.some((p) => p.kind !== "hidden")}
          onAdd={add}
          onRemove={remove}
          onClose={() => setDialog(false)}
        />
      )}
    </>
  );
}
