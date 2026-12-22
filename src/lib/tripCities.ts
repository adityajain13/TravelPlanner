import { nearestKnownCity } from "./destinations";
import { openTrip, readTrip, daySection, type TripState } from "./trips";
import { distanceKm } from "./geocode";
import { daysBetween } from "./dates";

/** A city or town a trip's pinned stops fall in. */
export interface CityHit {
  name: string;
  /** Lowercase ISO country code. */
  cc?: string;
  /** Middle of the stops there, for the map. */
  lat?: number;
  lng?: number;
  /** Middle of every group of stops there, as [lat, lng]: tells which city a stop belongs to. */
  at?: [number, number][];
}

/** Stops closer than this (km) to the first stop of a group share one lookup. */
const CLUSTER_KM = 12;
const CONCURRENCY = 4;
const CITY_CACHE = "tp-city-cache"; // "lat,lng" (2 dp) → CityHit
const TRIP_CACHE = "tp-trip-cities-3"; // trip id → { sig, cities }

type Pt = [number, number]; // [lng, lat]

function readCache<T>(key: string): Record<string, T> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null");
    return v && typeof v === "object" ? (v as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function putCache<T>(key: string, id: string, value: T) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...readCache<T>(key), [id]: value }));
  } catch {
    /* storage full or blocked: the lookup just runs again next time */
  }
}

/** The trip city a spot is in: the one with the closest group of stops. */
export function cityOf(lat: number, lng: number, cities: CityHit[]): CityHit | undefined {
  let best: CityHit | undefined;
  let bestKm = 40;
  for (const c of cities)
    for (const [y, x] of c.at ?? (c.lat != null && c.lng != null ? [[c.lat, c.lng]] : [])) {
      const km = distanceKm([x, y], [lng, lat]);
      if (km < bestKm) (bestKm = km), (best = c);
    }
  return best;
}

/** Pinned stops on the trip's days, as [lng, lat] (same rule as tripStats). */
function pinned(state: TripState): Pt[] {
  const { startDate, endDate } = state.meta;
  const out: Pt[] = [];
  for (const date of startDate && endDate ? daysBetween(startDate, endDate) : []) {
    const key = daySection(date);
    for (const it of state.items) if (it.section === key && it.lat != null && it.lng != null) out.push([it.lng, it.lat]);
  }
  return out;
}

/** Cheap fingerprint of the pinned coordinates: changes when stops are added, moved or removed. */
function signature(pts: Pt[]) {
  const lat = pts.reduce((s, p) => s + p[1], 0);
  const lng = pts.reduce((s, p) => s + p[0], 0);
  return `${pts.length}|${lat.toFixed(3)}|${lng.toFixed(3)}`;
}

/** Greedy grouping: a stop joins the first group whose first stop is within CLUSTER_KM; centre = mean. */
function clusterCentres(pts: Pt[]): Pt[] {
  const groups: Pt[][] = [];
  for (const p of pts) {
    const g = groups.find((grp) => distanceKm(grp[0], p) <= CLUSTER_KM);
    if (g) g.push(p);
    else groups.push([p]);
  }
  return groups.map((g) => [g.reduce((s, p) => s + p[0], 0) / g.length, g.reduce((s, p) => s + p[1], 0) / g.length]);
}

/** Photon's reverse lookup for one spot. Null when nothing named is there; throws on network or HTTP failure. */
export async function reverse([lng, lat]: Pt): Promise<CityHit | null> {
  const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const cached = readCache<CityHit>(CITY_CACHE)[cacheKey];
  if (cached) return cached;
  // A slow or stalled lookup gives up after 8 s (that spot is tried again next time)
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 8000);
  const res = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&limit=1&lang=en`, { signal: ac.signal }).finally(() => clearTimeout(t));
  if (!res.ok) throw new Error(`Photon ${res.status}`);
  const json = (await res.json()) as { features?: { properties?: Record<string, unknown> }[] };
  const p = json.features?.[0]?.properties;
  if (!p) return null;
  const name = [p.city, p.town, p.village, p.county, p.state, p.name].find((v): v is string => typeof v === "string" && v.trim() !== "");
  if (!name) return null;
  const hit: CityHit = { name: name.trim(), cc: typeof p.countrycode === "string" ? p.countrycode.toLowerCase() : undefined };
  putCache(CITY_CACHE, cacheKey, hit);
  return hit;
}

/** Runs fn over items, at most n at a time, keeping the input order in the results. */
async function mapPool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const at = (hit: CityHit | null, [lng, lat]: Pt): CityHit | null => hit && { ...hit, lat, lng, at: [[lat, lng]] };

const dedupe = (hits: (CityHit | null)[]) => {
  const out = new Map<string, CityHit>();
  for (const hit of hits) {
    if (!hit) continue;
    const k = `${hit.cc ?? ""}|${hit.name.toLowerCase()}`;
    const known = out.get(k);
    if (known) known.at = [...(known.at ?? []), ...(hit.at ?? [])];
    else out.set(k, { ...hit });
  }
  return [...out.values()];
};

/**
 * Instant answer with no network: the last full result if the pins haven't changed, else each area's
 * cached lookup or the nearest well-known city. tripCities() then refines it.
 */
export async function tripCitiesQuick(id: string): Promise<CityHit[]> {
  const { doc, ready } = openTrip(id);
  await ready;
  const pts = pinned(readTrip(doc));
  const known = readCache<{ sig: string; cities: CityHit[] }>(TRIP_CACHE)[id];
  if (known?.sig === signature(pts) && known.cities.length) return known.cities;
  const spots = readCache<CityHit>(CITY_CACHE);
  return dedupe(clusterCentres(pts).map((c) => at(spots[`${c[1].toFixed(2)},${c[0].toFixed(2)}`] ?? nearestKnownCity(c), c)));
}

/**
 * The cities and towns a trip's pinned stops are in, deduped by country and name. Cached per trip
 * (unchanged pins cost nothing) and per spot (a city is looked up once). A trip with a failed lookup
 * is not cached, so it is tried again next time; failed spots are skipped.
 */
export async function tripCities(id: string): Promise<CityHit[]> {
  const { doc, ready } = openTrip(id);
  await ready;
  const pts = pinned(readTrip(doc));
  const sig = signature(pts);
  const known = readCache<{ sig: string; cities: CityHit[] }>(TRIP_CACHE)[id];
  if (known?.sig === sig && known.cities.length) return known.cities;

  let failed = false;
  const results = await mapPool(clusterCentres(pts), CONCURRENCY, async (c) => {
    try {
      return at((await reverse(c)) ?? nearestKnownCity(c), c);
    } catch {
      // Map lookup unreachable: use the nearest well-known city for now, and look again next time
      failed = true;
      return at(nearestKnownCity(c), c);
    }
  });
  const cities = dedupe(results);
  // Only a complete, non-empty answer is kept (an empty one is looked up again next time)
  if (!failed && cities.length) putCache(TRIP_CACHE, id, { sig, cities });
  return cities;
}
