import { countryCodeOf } from "./destinations";
import { useCallback, useEffect, useRef, useState } from "react";

/** A country, city or single place (a landmark, a restaurant) you've been to, added by hand (trips count on their own). */
export interface VisitedPlace {
  id: string;
  name: string;
  /** hidden: something from a trip you took off this list (`key` says which). The trip itself is never touched. */
  kind: "city" | "country" | "place" | "hidden";
  /** Places: the city it's in, when known. */
  city?: string;
  cc?: string;
  lat?: number;
  lng?: number;
  year?: number;
  addedAt: number;
  /** hidden: key of the row that was removed. */
  key?: string;
  /** hidden: the trips it came from then. The same place from a later trip is listed again. */
  from?: string[];
  /** hidden country: cities added by hand don't bring it back either. */
  hand?: boolean;
}

/** One row of the "Places you've been" lists: from a trip, from a manual place, or both. */
export interface PlaceEntry {
  key: string;
  kind: "city" | "country" | "place";
  name: string;
  cc?: string;
  /** Title of the first trip it came from (shown as a hover note). */
  trip?: string;
  /** Ids of the trips it comes from. */
  trips: string[];
  /** The manual place behind it, when there is one (only those can be removed). */
  manual?: VisitedPlace;
  /** Places: the city it's in, when known (cityKey is that city's key). */
  city?: string;
  cityKey?: string;
  /** Cities: where it is, when known (dots on the background map). */
  lat?: number;
  lng?: number;
}

const KEY = "tp-visited";
const API = "/travelplanner/api/visited";
const JSON_HEADERS = { "content-type": "application/json" };

let regions: Intl.DisplayNames | null = null;
/** English name for a lowercase ISO country code ("jp" → "Japan"). */
export function countryName(cc: string) {
  try {
    if (!regions) regions = new Intl.DisplayNames(["en"], { type: "region" });
    return regions.of(cc.toUpperCase()) ?? cc.toUpperCase();
  } catch {
    return cc.toUpperCase();
  }
}

export const countryKey = (cc: string | undefined, name: string) => (cc ? cc.toLowerCase() : `name:${name.trim().toLowerCase()}`);
export const cityKey = (name: string, cc?: string) => `${(cc ?? "").toLowerCase()}|${name.trim().toLowerCase()}`;
/** Same name within ~1 km counts as the same place. */
export const placeKey = (name: string, lat?: number, lng?: number) =>
  `place|${name.trim().toLowerCase()}|${lat != null ? lat.toFixed(2) : ""},${lng != null ? lng.toFixed(2) : ""}`;

/**
 * Countries and cities across the trips and the manual places, each once. A manual place shadows the
 * trip-derived row with the same key, so it can be removed; trip rows always stay.
 */
export function placeEntries(input: {
  countries: { cc?: string; name: string; trip?: string; tripId?: string }[];
  cities: { name: string; cc?: string; trip?: string; tripId?: string; lat?: number; lng?: number }[];
  /** Pinned stops on trips. */
  places?: { name: string; cc?: string; city?: string; trip?: string; tripId?: string; lat: number; lng: number }[];
  manual: VisitedPlace[];
}): { countries: PlaceEntry[]; cities: PlaceEntry[]; places: PlaceEntry[] } {
  const countries = new Map<string, PlaceEntry>();
  const cities = new Map<string, PlaceEntry>();
  const places = new Map<string, PlaceEntry>();
  // Rows taken off the list, for the trips they came from. A removed country takes along the cities and places
  // those trips put in it; what was added by hand always shows
  const removed = input.manual.filter((p) => p.kind === "hidden");
  const hidden = (key: string, tripId?: string) =>
    removed.some((h) => (h.key ?? placeKey(h.name, h.lat, h.lng)) === key && (!h.from || (tripId ? h.from.includes(tripId) : !!h.hand)));
  const gone = (cc?: string, tripId?: string) => !!cc && hidden(cc.toLowerCase(), tripId);
  const from = (e: PlaceEntry, tripId?: string) => tripId && !e.trips.includes(tripId) && e.trips.push(tripId);

  const country = (code: string | undefined, name: string, o: { trip?: string; tripId?: string; byHand?: boolean } = {}) => {
    // Older trips have only a typed destination: find its country, or it would be listed twice
    const cc = code ?? countryCodeOf(name);
    if (!cc && !name.trim()) return undefined;
    const key = countryKey(cc, name);
    if (!o.byHand && hidden(key, o.tripId)) return undefined;
    let e = countries.get(key);
    if (!e) countries.set(key, (e = { key, kind: "country", name: cc ? countryName(cc) : name.trim(), cc: cc?.toLowerCase(), trips: [] }));
    e.trip ??= o.trip;
    from(e, o.tripId);
    return e;
  };
  for (const c of input.countries) country(c.cc, c.name, c);
  for (const c of input.cities) {
    const key = cityKey(c.name, c.cc);
    if (!c.name.trim() || gone(c.cc, c.tripId) || hidden(key, c.tripId)) continue;
    if (c.cc) country(c.cc, "", { tripId: c.tripId });
    let e = cities.get(key);
    if (!e) cities.set(key, (e = { key, kind: "city", name: c.name.trim(), cc: c.cc?.toLowerCase(), trip: c.trip, trips: [], lat: c.lat, lng: c.lng }));
    from(e, c.tripId);
  }
  for (const p of input.places ?? []) {
    const key = placeKey(p.name, p.lat, p.lng);
    if (!p.name.trim() || gone(p.cc, p.tripId) || hidden(key, p.tripId)) continue;
    let e = places.get(key);
    if (!e)
      places.set(
        key,
        (e = { key, kind: "place", name: p.name.trim(), cc: p.cc?.toLowerCase(), trip: p.trip, trips: [], lat: p.lat, lng: p.lng, city: p.city, cityKey: p.city ? cityKey(p.city, p.cc) : undefined }),
      );
    from(e, p.tripId);
  }
  for (const p of input.manual) {
    if (p.kind === "hidden") continue;
    // The country it's in, unless that was removed
    if (p.kind !== "country" && p.cc) country(p.cc, "");
    if (p.kind === "place") {
      const key = placeKey(p.name, p.lat, p.lng);
      const e = places.get(key);
      if (e) e.manual = p;
      else
        places.set(key, { key, kind: "place", name: p.name.trim(), cc: p.cc?.toLowerCase(), trips: [], lat: p.lat, lng: p.lng, city: p.city, cityKey: p.city ? cityKey(p.city, p.cc) : undefined, manual: p });
    } else if (p.kind === "country") {
      const e = country(p.cc, p.name, { byHand: true });
      if (e) e.manual = p;
    } else {
      const key = cityKey(p.name, p.cc);
      let e = cities.get(key);
      if (!e) cities.set(key, (e = { key, kind: "city", name: p.name.trim(), cc: p.cc?.toLowerCase(), trips: [] }));
      e.manual = p;
      if (e.lat == null || e.lng == null) {
        // A city that came along with a place has no spot of its own: use the place's
        const spot = p.lat != null && p.lng != null ? p : input.manual.find((x) => x.kind === "place" && x.lat != null && x.city && cityKey(x.city, x.cc) === key);
        e.lat = spot?.lat;
        e.lng = spot?.lng;
      }
    }
  }
  return { countries: [...countries.values()], cities: [...cities.values()], places: [...places.values()] };
}

/* ---------- storage: local copy first, server when reachable ---------- */

interface Store {
  places: VisitedPlace[];
  updatedAt: number;
  /** Edits made here that the server hasn't confirmed yet. */
  dirty: boolean;
}

function readLocal(): Store {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (s && Array.isArray(s.places)) return { places: s.places as VisitedPlace[], updatedAt: Number(s.updatedAt) || 0, dirty: !!s.dirty };
  } catch {
    /* unreadable: start empty */
  }
  return { places: [], updatedAt: 0, dirty: false };
}

function writeLocal(s: Store) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: the server copy still works */
  }
}

async function getServer(): Promise<{ places: VisitedPlace[]; updatedAt: number }> {
  const res = await fetch(API, { credentials: "same-origin", headers: JSON_HEADERS });
  if (!res.ok) throw new Error(`visited ${res.status}`);
  const j = (await res.json()) as { places?: VisitedPlace[]; updatedAt?: number };
  return { places: Array.isArray(j.places) ? j.places : [], updatedAt: Number(j.updatedAt) || 0 };
}

async function putServer(places: VisitedPlace[]): Promise<number> {
  const res = await fetch(API, { method: "PUT", credentials: "same-origin", headers: JSON_HEADERS, body: JSON.stringify({ places }) });
  if (!res.ok) throw new Error(`visited ${res.status}`);
  return Number(((await res.json()) as { updatedAt?: number }).updatedAt) || Date.now();
}

/**
 * The manual visited places. Reads the local copy at once, then syncs: a local copy with unsent edits
 * is pushed to the server, otherwise the server's copy replaces it. Edits are saved locally and sent
 * straight away; if that fails they stay "dirty" and go up on the next try (next load, or when back online).
 */
export function useVisited() {
  const [store, setStore] = useState<Store>(readLocal);
  const ref = useRef(store);

  const commit = useCallback((s: Store) => {
    ref.current = s;
    writeLocal(s);
    setStore(s);
  }, []);

  const push = useCallback(async () => {
    const cur = ref.current;
    if (!cur.dirty) return;
    try {
      const updatedAt = await putServer(cur.places);
      // A newer edit made meanwhile keeps itself dirty until its own save lands
      if (ref.current.places === cur.places) commit({ places: cur.places, updatedAt, dirty: false });
    } catch {
      /* offline or server down: still dirty, retried later */
    }
  }, [commit]);

  useEffect(() => {
    let alive = true;
    const start = ref.current;
    if (start.dirty) void push();
    else
      getServer()
        .then((s) => {
          // Skip if an edit landed while this was in flight
          if (alive && ref.current === start) commit({ places: s.places, updatedAt: s.updatedAt, dirty: false });
        })
        .catch(() => {});
    const online = () => void push();
    window.addEventListener("online", online);
    return () => {
      alive = false;
      window.removeEventListener("online", online);
    };
  }, [commit, push]);

  const edit = useCallback(
    (places: VisitedPlace[]) => {
      commit({ places, updatedAt: ref.current.updatedAt, dirty: true });
      void push();
    },
    [commit, push],
  );

  const add = useCallback((p: VisitedPlace) => edit([...ref.current.places.filter((x) => x.id !== p.id), p]), [edit]);
  const remove = useCallback((id: string) => edit(ref.current.places.filter((x) => x.id !== id)), [edit]);
  const setYear = useCallback((id: string, year?: number) => edit(ref.current.places.map((x) => (x.id === id ? { ...x, year } : x))), [edit]);

  /** Several at once (one save); entries with the same id are replaced. */
  const addAll = useCallback((ps: VisitedPlace[]) => edit([...ref.current.places.filter((x) => !ps.some((p) => p.id === x.id)), ...ps]), [edit]);

  return { places: store.places, add, addAll, remove, setYear };
}
