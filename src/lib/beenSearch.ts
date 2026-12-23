import { countryCodeOf, hasCoords, localDestinations, searchDestinations, type Destination } from "./destinations";
import { distanceKm, searchPlaces, type GeoHit } from "./geocode";
import { googleFirst, type GoogleSuggestion } from "./google";
import { nameMatch } from "./rankPlaces";
import { isGoogleSight, isSight } from "./sights";
import { countryName } from "./visited";

/*
 * Search for "Places you've been": countries, cities and sights. Google's answers, with OpenStreetMap only when Google
 * fails or has nothing to offer. States, provinces, shops, restaurants and the like are never offered.
 */

/** A search result: a city or country, a single place (landmark, park…), or either of those from Google. */
export type Result = { type: "dest"; d: Destination } | { type: "spot"; h: GeoHit } | { type: "google"; s: GoogleSuggestion; kind: "country" | "city" | "spot"; cc?: string };

export const resultName = (r: Result) => (r.type === "dest" ? r.d.name : r.type === "spot" ? r.h.name : r.s.main);
export const isArea = (r: Result) => r.type === "dest" || (r.type === "google" && r.kind !== "spot");

const same = (a: string, b: string) => nameMatch(a, b) === 5;

/** The town in Google's one-line address: "20 W 34th St., New York, NY, USA" → "New York". */
function townIn(secondary?: string): string | undefined {
  const parts = (secondary ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, -1);
  while (parts.length && /^[A-Z]{2,3}(?: [\dA-Z ]+)?$/.test(parts[parts.length - 1])) parts.pop(); // "NY", "ON M5V 3L9"
  return parts.pop()?.replace(/ [A-Z]{2,3}$/, ""); // "Sydney NSW"
}

/** City and country only. The state shows just when two results would otherwise look the same (two Springfields). */
export function noteFor(r: Result, all: Result[]): string {
  if (r.type === "spot") return [r.h.city !== r.h.name && r.h.city, r.h.countryCode && countryName(r.h.countryCode)].filter(Boolean).join(", ") || "Place";
  const cc = r.type === "dest" ? r.d.countryCode : r.cc;
  const where = r.type === "dest" ? r.d.context : r.s.secondary;
  if (r.type === "google" && r.kind === "spot") {
    const town = townIn(where);
    return [town !== r.s.main && town, cc && countryName(cc)].filter(Boolean).join(", ") || where || "Place";
  }
  if ((r.type === "dest" ? r.d.kind : r.kind) === "country") return "Country";
  const twin = all.some((o) => o !== r && isArea(o) && resultName(o) === resultName(r) && (o.type === "dest" ? o.d.countryCode : o.type === "google" ? o.cc : undefined) === cc);
  return (!twin && cc && countryName(cc)) || where || "City";
}

/* ---------- Google ---------- */

const CITY_TYPES = ["locality", "postal_town", "administrative_area_level_3", "sublocality", "sublocality_level_1"];
const REGION_TYPES = ["administrative_area_level_1", "administrative_area_level_2", "continent"];
const ADDRESS_TYPES = ["street_address", "premise", "subpremise", "postal_code", "plus_code", "intersection", "street_number"];

async function fromGoogle(term: string, signal: AbortSignal): Promise<Result[]> {
  const found = await googleFirst(term, { signal });
  if (!found.length) return [];
  const has = (s: GoogleSuggestion, types: string[]) => types.some((t) => s.types?.includes(t));
  const rows = found.flatMap((s): Result[] => {
    if (has(s, ["country"])) return [{ type: "google", s, kind: "country", cc: countryCodeOf(s.main) }];
    const cc = countryCodeOf(s.secondary ?? "");
    if (has(s, CITY_TYPES)) return [{ type: "google", s, kind: "city", cc }];
    if (has(s, REGION_TYPES)) return [];
    if (has(s, ADDRESS_TYPES) && !has(s, ["tourist_attraction"])) return [];
    return isGoogleSight(s.main, s.types) ? [{ type: "google", s, kind: "spot", cc }] : [];
  });
  // Countries and big cities the app knows by heart come first (Google leans towards wherever you are: Paris, Ontario)
  const known = localDestinations(term).filter((d) => nameMatch(term, d.name) >= 3);
  const rest = rows.filter((r) => !(isArea(r) && r.type === "google" && known.some((d) => same(d.name, r.s.main) && d.countryCode === r.cc)));
  // A few cities are filed only as regions (Okinawa, Kaohsiung): when that's the name typed, ask the open map for the city
  const region = found.find((s) => has(s, REGION_TYPES) && !has(s, CITY_TYPES) && same(term, s.main));
  const cities =
    region && ![...known.map((d) => d.name), ...rest.filter(isArea).map(resultName)].some((n) => same(n, region.main))
      ? (await searchDestinations(term, signal).catch(() => [])).filter((d) => AREA_KINDS.has(d.kind) && same(d.name, region.main)).slice(0, 1)
      : [];
  return [...[...known, ...cities].map((d): Result => ({ type: "dest", d })), ...rest].slice(0, 8);
}

/* ---------- OpenStreetMap ---------- */

/** Destination kinds that count as a country or a city (towns, villages and the like count as cities). */
const AREA_KINDS = new Set(["country", "city", "town", "village", "locality", "district", "island", "municipality"]);
/** Never offered: states, provinces, counties and other regions. */
const REGION_KINDS = new Set(["state", "province", "county", "region", "state_district"]);

/** The same city found twice: same name and country, close together (Paris, Texas stays; so do two Springfields). */
const sameArea = (a: Destination, b: Destination) =>
  a.kind !== "country" &&
  b.kind !== "country" &&
  a.name.toLowerCase() === b.name.toLowerCase() &&
  a.countryCode === b.countryCode &&
  hasCoords(a) &&
  hasCoords(b) &&
  distanceKm([a.lng, a.lat], [b.lng, b.lat]) < 50;

async function fromOsm(term: string, signal: AbortSignal): Promise<Result[]> {
  // Cities and countries from one search, single places from the other; either may fail on its own
  const [allDests, found] = await Promise.all([
    searchDestinations(term, signal).catch(() => [] as Destination[]),
    searchPlaces(term, { signal }).catch(() => [] as GeoHit[]),
  ]);
  const dests = allDests.filter((d) => !REGION_KINDS.has(d.kind));
  let spots = found.filter((h) => !REGION_KINDS.has(h.kind ?? "") && h.kind !== "country" && !h.shop && isSight({ name: h.name, type: h.category }));
  // Anything the city search finds that isn't a country or city-like area counts as a single place
  // and a city the search lists several times (once per map outline) shows once
  const areas = dests.filter((d) => AREA_KINDS.has(d.kind)).filter((d, i, all) => !all.slice(0, i).some((o) => sameArea(o, d)));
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
  return ranked.filter((x) => !full || x.score >= 3).slice(0, 8).map((x) => x.r);
}

export async function searchBeen(term: string, signal: AbortSignal): Promise<Result[]> {
  const google = await fromGoogle(term, signal);
  if (google.length || signal.aborted) return google;
  return fromOsm(term, signal);
}
