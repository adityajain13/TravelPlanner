import { continentOf } from "../../lib/continents";
import { useEffect, useImperativeHandle, useMemo, useState, type Ref } from "react";
import { Plus } from "lucide-react";
import type { TripIndexRow } from "../../lib/db";
import { loadTripPlaces, sightsOf, type ServerStop, type TripPlace } from "../../lib/tripStats";
import { cityOf, tripCities, tripCitiesQuick, type CityHit } from "../../lib/tripCities";
import { cityKey, countryKey, placeEntries, placeKey, useVisited, type VisitedPlace } from "../../lib/visited";
import { statusOf } from "../../lib/tripStatus";
import { CountUp } from "../motion";
import { CityDots } from "./CityDots";
import { PlacesBeen } from "./PlacesBeen";

const int = (n: number) => Math.round(n).toLocaleString();

interface Found {
  cities: Record<string, CityHit[]>;
  /** Sights per trip, from the server's copy of the trips. */
  places: Record<string, TripPlace[]>;
}

/** What the server knows of these trips' cities and sights; asks again while it's still looking cities up. Throws when unreachable. */
async function askServer(ids: string[], onPart: (f: Found, done: boolean) => void, stop: () => boolean = () => false) {
  for (let round = 0; round < 12 && !stop(); round++) {
    const res = await fetch(`/travelplanner/api/visited/cities?trips=${encodeURIComponent(ids.join(","))}`, { credentials: "same-origin" });
    if (!res.ok) throw new Error(`cities ${res.status}`);
    const j = (await res.json()) as { cities: Record<string, CityHit[]>; stops?: Record<string, ServerStop[]>; complete: boolean };
    const places = Object.fromEntries(Object.entries(j.stops ?? {}).map(([id, s]) => [id, sightsOf(s)]));
    onPart({ cities: j.cities, places }, j.complete);
    if (j.complete) return;
  }
}

/** One trip's rows for the list: its country, cities and sights. */
function rowsOf(t: TripIndexRow, cities: CityHit[], places: TripPlace[]) {
  const by = { trip: t.title, tripId: t.id };
  return {
    countries: [{ cc: t.countryCode, name: t.destination ?? "", ...by }],
    cities: cities.map((c) => ({ ...c, ...by })),
    places: places.map((p) => {
      const city = cityOf(p.lat, p.lng, cities);
      return { ...p, city: city?.name, cc: city?.cc ?? t.countryCode, ...by };
    }),
  };
}

export interface TravelStatsHandle {
  /** What a trip has on the list, for the question asked when it's deleted; null when it isn't on it. */
  added: (id: string) => { cities: number; places: number } | null;
  /** Reads what the trip has on the list; call the result once the trip is gone to keep it there. */
  prepareKeep: (id: string) => Promise<() => void>;
}

/**
 * Continents, countries, cities and places from the user's own finished trips, plus places added by hand.
 * A trip counts from the moment it's done (marked, or past its dates if never marked), not while it's planned or on.
 */
export function TravelStats({ trips, today, ref }: { trips: TripIndexRow[]; today: string; ref?: Ref<TravelStatsHandle> }) {
  const counted = useMemo(
    () =>
      trips.filter(
        (t) => !t.owner && !t.shareToken && statusOf(t.status, t.endDate, today) === "done",
      ),
    [trips, today],
  );
  const { places: manual, add, addAll, remove } = useVisited();
  const [dialog, setDialog] = useState(false);

  // Places and cities open each trip, so they load once the page is idle
  const key = counted.map((t) => t.id).join(",");
  // Places (from the trips on this device) come back fast; cities need a map lookup per area, so they
  // load separately and fill in trip by trip, and never hold the places count up
  const [placesLoaded, setPlacesLoaded] = useState<{ key: string; places: Record<string, TripPlace[]> } | null>(null);
  const [citiesLoaded, setCitiesLoaded] = useState<{ key: string; cities: Record<string, CityHit[]>; done: boolean } | null>(null);
  // Stands in for trips this device has never opened
  const [serverPlaces, setServerPlaces] = useState<Record<string, TripPlace[]>>({});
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
          await askServer(
            ids,
            (f, done) => {
              if (cancelled) return;
              for (const [id, list] of Object.entries(f.cities)) if (list.length || !found[id]?.length) found[id] = list;
              setCitiesLoaded({ key, cities: { ...found }, done });
              setServerPlaces(f.places);
            },
            () => cancelled,
          );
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

  const placesFor = (id: string) => (tripPlaces?.[id]?.length ? tripPlaces[id] : (serverPlaces[id] ?? []));

  const { countries, cities, places } = useMemo(() => {
    const rows = counted.map((t) => rowsOf(t, tripCityLists?.[t.id] ?? [], placesFor(t.id)));
    return placeEntries({ countries: rows.flatMap((r) => r.countries), cities: rows.flatMap((r) => r.cities), places: rows.flatMap((r) => r.places), manual });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counted, tripCityLists, tripPlaces, serverPlaces, manual]);

  // Rows removed before removals knew their trips: they count for the trips listed now, not for later ones
  useEffect(() => {
    if (!key || !manual.some((p) => p.kind === "hidden" && !p.from)) return;
    addAll(manual.filter((p) => p.kind === "hidden" && !p.from).map((p) => ({ ...p, from: key.split(","), hand: true })));
  }, [key, manual, addAll]);

  useImperativeHandle(ref, () => ({
    added: (id) => {
      const mine = (e: { trips: string[] }) => e.trips.includes(id);
      if (!counted.some((t) => t.id === id)) return null;
      return { cities: cities.filter(mine).length, places: places.filter(mine).length };
    },
    prepareKeep: async (id) => {
      const t = counted.find((x) => x.id === id);
      if (!t) return () => undefined;
      let cityList = citiesLoaded?.done && tripCityLists ? tripCityLists[id] : undefined;
      let placeList = tripPlaces?.[id]?.length ? tripPlaces[id] : await loadTripPlaces(id).catch(() => [] as TripPlace[]);
      if (!cityList || !placeList.length) {
        await askServer([id], (f) => {
          cityList = f.cities[id] ?? cityList;
          if (!placeList.length) placeList = f.places[id] ?? [];
        }).catch(async () => {
          cityList ??= await tripCities(id).catch(() => []);
        });
      }
      const rows = placeEntries({ ...rowsOf(t, cityList ?? [], placeList), manual: manual.filter((p) => p.kind === "hidden") });
      // Leave out what's there by hand already
      const have = new Set(manual.map((p) => (p.kind === "country" ? countryKey(p.cc, p.name) : p.kind === "city" ? cityKey(p.name, p.cc) : p.kind === "place" ? placeKey(p.name, p.lat, p.lng) : "")));
      const now = Date.now();
      const kept: VisitedPlace[] = [...rows.countries, ...rows.cities, ...rows.places]
        .filter((e) => !have.has(e.key))
        .map((e) => ({ id: crypto.randomUUID(), name: e.name, kind: e.kind, cc: e.cc, lat: e.lat, lng: e.lng, city: e.city, addedAt: now }));
      return () => {
        if (kept.length) addAll(kept);
      };
    },
  }));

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
      <section aria-label="Travel stats" className="see-through mb-10 grid grid-cols-4 overflow-hidden rounded-2xl border border-line bg-surface [--fill:var(--surface)]">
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
          onAddAll={addAll}
          onRemove={remove}
          onClose={() => setDialog(false)}
        />
      )}
    </>
  );
}
