import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Globe2, Loader2, MapPin, Search, X } from "lucide-react";
import { Modal } from "../Modal";
import { hasCoords, resolveDestination, localDestinations, searchDestinations, type Destination } from "../../lib/destinations";
import { cityKey, countryKey, countryName, placeKey, type PlaceEntry, type VisitedPlace } from "../../lib/visited";
import { distanceKm, searchPlaces, type GeoHit } from "../../lib/geocode";
import { isSight } from "../../lib/sights";
import { nameMatch } from "../../lib/rankPlaces";
import { useListKeys } from "../../lib/useListKeys";
import { reverse } from "../../lib/tripCities";

/** Destination kinds that count as a country or a city (towns, villages and the like count as cities). */
const AREA_KINDS = new Set(["country", "city", "town", "village", "locality", "district", "island", "municipality"]);

/** City and country only. The state shows just when two results would otherwise look the same (two Springfields). */
function noteFor(r: Result, all: Result[]): string {
  if (r.type === "spot") return [r.h.city !== r.h.name && r.h.city, r.h.countryCode && countryName(r.h.countryCode)].filter(Boolean).join(", ") || "Place";
  if (r.d.kind === "country") return "Country";
  const twin = all.some((o) => o !== r && o.type === "dest" && o.d.name === r.d.name && o.d.countryCode === r.d.countryCode);
  return (!twin && r.d.countryCode && countryName(r.d.countryCode)) || r.d.context || "City";
}

const CLOSED_KEY = "tp-been-closed";
function readClosed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** The same city found twice: same name and country, close together (Paris, Texas stays; so do two Springfields). */
const sameArea = (a: Destination, b: Destination) =>
  a.kind !== "country" &&
  b.kind !== "country" &&
  a.name.toLowerCase() === b.name.toLowerCase() &&
  a.countryCode === b.countryCode &&
  hasCoords(a) &&
  hasCoords(b) &&
  distanceKm([a.lng, a.lat], [b.lng, b.lat]) < 50;

/** Never offered: states, provinces, counties and other regions. */
const REGION_KINDS = new Set(["state", "province", "county", "region", "state_district"]);

/** A search result: a city or country, or a single place (landmark, restaurant…). */
type Result = { type: "dest"; d: Destination } | { type: "spot"; h: GeoHit };

const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const byName = (a: PlaceEntry, b: PlaceEntry) => a.name.localeCompare(b.name);

/** The "Places you've been" sheet: countries and cities from trips and by hand, with search to add more. */
export function PlacesBeen({
  countries,
  cities,
  places,
  hidden: hiddenRows,
  empty,
  onAdd,
  onRemove,
  onClose,
}: {
  countries: PlaceEntry[];
  cities: PlaceEntry[];
  /** Single places: pinned stops on trips and the ones added by hand. */
  places: PlaceEntry[];
  /** Rows that were removed. */
  hidden: VisitedPlace[];
  /** No manual places yet: show the hint. */
  empty: boolean;
  onAdd: (p: VisitedPlace) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [status, setStatus] = useState<"idle" | "searching" | "done" | "none">("idle");
  const [picking, setPicking] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);

  // Debounced search, cancelling the previous request on each keystroke
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      setStatus("idle");
      return;
    }
    const ac = new AbortController();
    setStatus("searching");
    const t = setTimeout(() => {
      // Cities and countries from one search, single places from the other; either may fail on its own
      Promise.all([
        searchDestinations(term, ac.signal).catch(() => [] as Destination[]),
        searchPlaces(term, { signal: ac.signal }).catch(() => [] as GeoHit[]),
      ])
        .then(([allDests, found]) => {
          const dests = allDests.filter((d) => !REGION_KINDS.has(d.kind));
          let spots = found.filter((h) => !REGION_KINDS.has(h.kind ?? "") && h.kind !== "country" && !h.shop && isSight({ name: h.name, type: h.category }));
          if (ac.signal.aborted) return;
          // Anything the city search finds that isn't a country or city-like area counts as a single place
          // and a city the search lists several times (once per map outline) shows once
          const areas = dests
            .filter((d) => AREA_KINDS.has(d.kind))
            .filter((d, i, all) => !all.slice(0, i).some((o) => sameArea(o, d)));
          const asSpots: GeoHit[] = dests
            .filter((d) => !AREA_KINDS.has(d.kind) && hasCoords(d))
            .map((d) => ({ name: d.name, lat: d.lat!, lng: d.lng!, countryCode: d.countryCode, address: d.context }));
          spots = [...asSpots, ...spots];
          // Best match for what was typed first, whatever its size. Equally good: well-known cities and countries, then
          // the general search's order, which puts the famous one first (Central Park the park before the small town)
          const near = (h: GeoHit, d: Destination) => h.name.toLowerCase() === d.name.toLowerCase() && hasCoords(d) && distanceKm([h.lng, h.lat], [d.lng, d.lat]) < 50;
          const known = new Set(localDestinations(term).map((d) => `${d.name}|${d.countryCode}`));
          const fame = (i: number) => (i < 0 ? 3.5 : i);
          const ranked = [
            ...areas.map((d) => ({
              r: { type: "dest", d } as Result,
              score: nameMatch(term, d.name, `${d.context} ${d.countryCode ? countryName(d.countryCode) : ""}`),
              order: d.kind === "country" || known.has(`${d.name}|${d.countryCode}`) ? -1 : fame(found.findIndex((h) => near(h, d))),
            })),
            ...spots
              .filter((h) => !areas.some((d) => near(h, d)))
              .map((h) => ({ r: { type: "spot", h } as Result, score: nameMatch(term, h.name, h.address), order: fame(found.indexOf(h)) })),
          ].sort((x, y) => y.score - x.score || x.order - y.order);
          // Once something matches every word, leave out what only matches some
          const full = ranked.some((x) => x.score >= 3);
          const r = ranked.filter((x) => !full || x.score >= 3).slice(0, 8).map((x) => x.r);
          setResults(r);
          setStatus(r.length ? "done" : "none");
        })
        .catch((e) => {
          if ((e as Error).name === "AbortError") return;
          setResults([]);
          setStatus("none");
        });
    }, 250);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [q]);

  // Highlight an existing chip briefly, then let it go
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(t);
  }, [flash]);

  // Pressing a country shows only its cities and places; pressing a city only its places
  const [inCountry, setInCountry] = useState<PlaceEntry | null>(null);
  const [inCity, setInCity] = useState<PlaceEntry | null>(null);
  const clearFilter = () => (setInCountry(null), setInCity(null));
  // Keep the dialog's height while filtering, so chips don't move from under the pointer as the lists get shorter
  const holdHeight = () => {
    if (body.current) body.current.style.minHeight = `${Math.min(body.current.offsetHeight, window.innerHeight * 0.7)}px`;
  };
  const pressCountry = (e: PlaceEntry) => {
    holdHeight();
    const next = inCountry?.key === e.key ? null : e;
    setInCountry(next);
    if (next && inCity && inCity.cc !== next.cc) setInCity(null);
  };
  const shownCities = inCountry ? cities.filter((e) => e.cc && e.cc === inCountry.cc) : cities;
  const shownPlaces = places.filter((e) => (!inCountry || (e.cc && e.cc === inCountry.cc)) && (!inCity || e.cityKey === inCity.key));

  const [undo, setUndo] = useState<{ name: string; run: () => void } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(t);
  }, [undo]);

  // Folded sections, remembered on this device
  const [closed, setClosed] = useState<string[]>(readClosed);
  const fold = (id: string) => {
    if (body.current) body.current.style.minHeight = "";
    const next = closed.includes(id) ? closed.filter((x) => x !== id) : [...closed, id];
    setClosed(next);
    try {
      localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
    } catch {
      /* just not remembered */
    }
  };

  // Already on the list: make sure it's on show, then flash it
  const highlight = (key: string) => {
    clearFilter();
    setClosed([]);
    setFlash(key);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => body.current?.querySelector<HTMLElement>(`[data-place-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" })),
    );
  };

  /** Picked by name in the search after being removed: list it again, with whatever trips have in it. */
  const unhide = (key: string) => hiddenRows.filter((h) => (h.key ?? "") === key).forEach((h) => onRemove(h.id));

  const existing = (d: Destination) => {
    const cc = d.countryCode?.toLowerCase();
    if (d.kind === "country") return countries.find((e) => e.key === countryKey(cc, d.name));
    return cities.find((e) => e.key === cityKey(d.name, cc));
  };

  // Adding something smaller brings the bigger places along (a place → its city and country), unless they're shown already
  const addCountry = (cc: string, fallback?: string) => {
    if (countries.some((e) => e.key === countryKey(cc, ""))) return;
    const named = countryName(cc);
    onAdd({ id: newId(), name: named === cc.toUpperCase() && fallback ? fallback : named, kind: "country", cc, addedAt: Date.now() });
  };

  async function pickSpot(h: GeoHit) {
    clearFilter();
    const key = placeKey(h.name, h.lat, h.lng);
    setQ("");
    setResults([]);
    if (places.some((e) => e.key === key)) return highlight(key);
    setPicking(true);
    const where = await reverse([h.lng, h.lat]).catch(() => null);
    const cc = (h.countryCode ?? where?.cc)?.toLowerCase();
    const city = where?.name && where.name.toLowerCase() !== h.name.toLowerCase() ? where.name : undefined;
    unhide(key);
    onAdd({ id: newId(), name: h.name, kind: "place", city, cc, lat: h.lat, lng: h.lng, addedAt: Date.now() });
    if (city && !cities.some((e) => e.key === cityKey(city, cc))) onAdd({ id: newId(), name: city, kind: "city", cc, lat: h.lat, lng: h.lng, addedAt: Date.now() });
    if (cc) addCountry(cc);
    setPicking(false);
  }

  async function pick(d: Destination) {
    clearFilter();
    const hit = existing(d);
    setQ("");
    setResults([]);
    if (hit) return highlight(hit.key);
    setPicking(true);
    let place = d;
    if (!hasCoords(d)) place = await resolveDestination(d).catch(() => d);
    const kind = d.kind === "country" ? "country" : "city";
    const cc = place.countryCode?.toLowerCase();
    const coords = hasCoords(place) ? { lat: place.lat, lng: place.lng } : {};
    unhide(kind === "country" ? countryKey(cc, place.name) : cityKey(place.name, cc));
    onAdd({ id: newId(), name: place.name, kind, cc, ...coords, addedAt: Date.now() });
    // A city brings its country along, unless the country is already shown
    if (kind === "city" && cc) addCountry(cc, d.context);
    setPicking(false);
  }

  const choose = (r: Result) => void (r.type === "dest" ? pick(r.d) : pickSpot(r.h));
  // Results from before the last keystroke stay on screen while searching: don't let Enter pick from those
  const keys = useListKeys("places-been-results", results, choose, status === "done" && !picking);

  const showResults = q.trim().length >= 2;
  // One way: trips add to this list, and nothing done here changes a trip
  const remove = (e: PlaceEntry) => {
    if (inCountry?.key === e.key) setInCountry(null);
    if (inCity?.key === e.key) setInCity(null);
    holdHeight();
    if (e.manual) onRemove(e.manual.id);
    // What a trip put here stays in the trip: just remember not to list it. (A country also comes from its cities.)
    const hide: VisitedPlace | null = e.trips.length || e.kind === "country" ? { id: newId(), name: e.name, kind: "hidden", key: e.key, from: e.trips, hand: e.kind === "country", addedAt: Date.now() } : null;
    if (hide) onAdd(hide);
    setUndo({
      name: e.name,
      run: () => {
        if (hide) onRemove(hide.id);
        if (e.manual) onAdd(e.manual);
        setUndo(null);
      },
    });
  };
  const section = (id: string) => ({ flash, onRemove: remove, open: !closed.includes(id), onFold: () => fold(id) });

  return (
    <Modal title="Places you've been" icon={<Globe2 />} size="md" onClose={onClose}>
      <div ref={body} className="space-y-6">
        <div>
          <label className="relative block">
            <span className="sr-only">Add a place, city or country you've been to</span>
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Add a place, city or country"
              readOnly={picking}
              autoComplete="off"
              {...keys.field}
              className="w-full rounded-full border border-line bg-bg py-2.5 pr-4 pl-10 text-[15px] placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </label>
          {showResults && (
            <div className="mt-2 overflow-hidden rounded-2xl border border-line bg-bg">
              {status === "searching" && results.length === 0 && <p className="px-4 py-3 text-sm text-muted">Searching…</p>}
              {status === "none" && <p className="px-4 py-3 text-sm text-muted">No matches</p>}
              {results.length > 0 && (
                <ul {...keys.list} className="max-h-60 overflow-y-auto">
                  {results.map((r, i) => {
                    const name = r.type === "dest" ? r.d.name : r.h.name;
                    const note = noteFor(r, results);
                    return (
                      <li key={`${r.type}-${name}-${i}`} className="border-t border-line first:border-t-0">
                        <button
                          type="button"
                          {...keys.row(i)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => choose(r)}
                          disabled={picking}
                          className={`flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[15px] disabled:opacity-60 ${i === keys.active ? "bg-accent/15" : ""}`}
                        >
                          {r.type === "dest" ? <Globe2 className="size-4 shrink-0 text-muted" aria-hidden /> : <MapPin className="size-4 shrink-0 text-muted" aria-hidden />}
                          <span className="min-w-0 truncate">{name}</span>
                          <span className="min-w-0 flex-1 truncate text-[13px] text-muted">{note}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
          {picking && (
            <p className="mt-2 flex items-center gap-2 text-sm text-muted">
              <Loader2 className="size-4 animate-spin" /> Adding…
            </p>
          )}
          {empty && <p className="mt-3 text-sm text-muted">Been somewhere before you used Atlas? Add it here.</p>}
        </div>

        <Section title="Countries" items={countries} {...section("countries")} selected={inCountry?.key} onPress={pressCountry} />
        <Section
          title={inCountry ? `Cities in ${inCountry.name}` : "Cities"}
          items={shownCities}
          {...section("cities")}
          selected={inCity?.key}
          onPress={(e) => (holdHeight(), setInCity(inCity?.key === e.key ? null : e))}
          note={(e) => (inCountry ? undefined : e.cc?.toUpperCase())}
          onClear={inCountry ? clearFilter : undefined}
        />
        <Section
          title={inCity || inCountry ? `Places in ${(inCity ?? inCountry)!.name}` : "Places"}
          items={shownPlaces}
          {...section("places")}
          note={(e) => (inCity ? undefined : (e.city ?? e.cc?.toUpperCase()))}
          onClear={inCity ? () => setInCity(null) : inCountry ? clearFilter : undefined}
        />
        {undo && (
          // Floats over the end of the list, taking no room: the next × stays where it is
          <div className="sticky bottom-0 z-10 -mt-6 h-0">
          <div role="status" className="absolute inset-x-0 bottom-0 flex items-center gap-3 rounded-full border border-line bg-surface-2 py-2 pr-2 pl-4 text-sm shadow-xl">
            <span className="min-w-0 flex-1 truncate">Removed {undo.name}</span>
            <button type="button" onClick={undo.run} className="shrink-0 rounded-full px-3 py-1 font-semibold text-accent hover:bg-surface">
              Undo
            </button>
          </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function Section({
  title,
  items,
  flash,
  onRemove,
  open,
  onFold,
  selected,
  onPress,
  note,
  onClear,
}: {
  title: string;
  items: PlaceEntry[];
  flash: string | null;
  onRemove: (e: PlaceEntry) => void;
  open: boolean;
  onFold: () => void;
  /** Key of the entry the lists below are filtered by. */
  selected?: string;
  /** Makes the chips pressable filters. */
  onPress?: (e: PlaceEntry) => void;
  /** Small muted text after the name. */
  note?: (e: PlaceEntry) => string | undefined;
  /** This list is filtered: go back to all of it. */
  onClear?: () => void;
}) {
  const sorted = useMemo(() => [...items].sort(byName), [items]);
  return (
    <section>
      <div className="mb-2.5 flex items-center gap-3">
        <h3 className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onFold}
            aria-expanded={open}
            className="-ml-1 flex w-full items-center gap-1.5 rounded-md px-1 py-1 text-left text-[11px] font-semibold tracking-widest text-muted uppercase hover:text-fg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <ChevronRight className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden />
            <span className="min-w-0 truncate">{title}</span> <span className="tabular-nums">· {items.length}</span>
          </button>
        </h3>
        {onClear && (
          <button type="button" onClick={onClear} className="shrink-0 rounded-md px-1 text-[13px] font-semibold text-accent hover:underline">
            Show all
          </button>
        )}
      </div>
      {!open ? null : sorted.length === 0 ? (
        <p className="text-sm text-muted">None yet.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {sorted.map((e) => {
            const extra = note?.(e);
            const on = selected === e.key;
            const label = (
              <>
                <span className="min-w-0 truncate">{e.name}</span>
                {extra && <span className={`max-w-28 shrink-0 truncate text-[11px] font-semibold ${on ? "opacity-70" : "text-muted"}`}>{extra}</span>}
              </>
            );
            const inner = `flex min-w-0 items-center gap-1.5 py-1 pr-1 pl-3`;
            return (
              <li
                key={e.key}
                data-place-key={e.key}
                title={e.trip}
                className={`inline-flex max-w-full items-center rounded-full border text-sm ${
                  on ? "border-accent bg-accent font-semibold text-on-accent" : flash === e.key ? "border-accent bg-accent/15" : `border-line bg-bg ${onPress ? "hover:border-muted" : ""}`
                }`}
              >
                {onPress ? (
                  <button type="button" aria-pressed={on} onClick={() => onPress(e)} className={`${inner} cursor-pointer rounded-full focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none`}>
                    {label}
                  </button>
                ) : (
                  <span className={inner}>{label}</span>
                )}
                  <button
                    type="button"
                    onClick={() => onRemove(e)}
                    aria-label={`Remove ${e.name}`}
                    className={`mr-1 grid size-6 shrink-0 place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${on ? "" : "text-muted hover:text-danger"}`}
                  >
                    <X className="size-3.5" />
                  </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
