import { countryCodeOf, hasCoords, searchDestinations } from "./destinations";
import { distanceKm } from "./geocode";
import { countryKey, countryName, type PlaceEntry } from "./visited";

/*
 * A pasted list of places you've been, one a line: "Paris, France", "Japan", or with its spot "Paris, France, 48.86, 2.35".
 * ", place" at the end marks a single place (a park, a landmark) instead of a city.
 */

export interface ListRow {
  line: string;
  kind: "city" | "country" | "place";
  name: string;
  cc: string;
  lat?: number;
  lng?: number;
}

/** Spelling aside: "Höfn" = "Hofn", "St. Louis" = "Saint Louis", "New York City" = "New York", "Washington, D.C." = "Washington". */
export const plainName = (s: string) =>
  s
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ð/g, "d")
    .replace(/þ/g, "th")
    .replace(/ø/g, "o")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\bst\b\.?|\bste\b\.?/g, "saint")
    .replace(/\./g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/(?<=\S) (?:city|dc|town|shi)$/, "");

export function parseList(text: string): { rows: ListRow[]; bad: string[] } {
  const rows: ListRow[] = [];
  const bad: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^\s*(?:[-•*]|\d+[.)])\s+/, "").trim();
    if (!line) continue;
    const parts = line.split(",").map((p) => p.trim()).filter(Boolean);
    const place = parts.length > 2 && /^place$/i.test(parts[parts.length - 1]);
    if (place) parts.pop();
    const nums = parts.slice(-2).map(Number);
    const spot = parts.length > 2 && nums.every(Number.isFinite) && Math.abs(nums[0]) <= 90 && Math.abs(nums[1]) <= 180 ? { lat: nums[0], lng: nums[1] } : {};
    if ("lat" in spot) parts.splice(-2);
    const cc = countryCodeOf(parts[parts.length - 1])?.toLowerCase();
    if (!cc) bad.push(line);
    else if (parts.length === 1) rows.push({ line, kind: "country", name: countryName(cc), cc });
    else rows.push({ line, kind: place ? "place" : "city", name: parts[0], cc, ...spot });
  }
  return { rows, bad };
}

/** The row's entry on the list already, however it's spelled there. Neighbours (Vancouver, North Vancouver) stay apart. */
function onList(r: ListRow, lists: { countries: PlaceEntry[]; cities: PlaceEntry[]; places: PlaceEntry[] }): boolean {
  if (r.kind === "country") return lists.countries.some((e) => e.key === countryKey(r.cc, r.name));
  const name = plainName(r.name);
  return (r.kind === "city" ? lists.cities : lists.places).some((e) => {
    if (e.cc && e.cc !== r.cc) return false;
    const other = plainName(e.name);
    const km = r.lat != null && e.lat != null ? distanceKm([r.lng!, r.lat], [e.lng!, e.lat]) : undefined;
    // Two towns can share a name; the spot of a city from a trip is where the stops were, so allow for its size
    if (other === name) return km == null || km < 80;
    // "Vik" is "Vík í Mýrdal"
    return km != null && km < 8 && (other.startsWith(`${name} `) || name.startsWith(`${other} `));
  });
}

/** Splits rows into the ones to add (each once) and the ones already there. */
export function sortRows(rows: ListRow[], lists: Parameters<typeof onList>[1]): { fresh: ListRow[]; had: ListRow[] } {
  const fresh: ListRow[] = [];
  const had: ListRow[] = [];
  for (const r of rows) {
    if (fresh.some((f) => f.kind === r.kind && f.cc === r.cc && plainName(f.name) === plainName(r.name))) continue;
    (onList(r, lists) ? had : fresh).push(r);
  }
  return { fresh, had };
}

/** Finds where a city is, for its dot on the map. Without an answer it's listed all the same. */
export async function locate(r: ListRow): Promise<ListRow> {
  if (r.kind === "country" || r.lat != null) return r;
  const found = await searchDestinations(`${r.name}, ${countryName(r.cc)}`).catch(() => []);
  const hit = found.find((d) => hasCoords(d) && d.kind !== "country" && d.countryCode?.toLowerCase() === r.cc && plainName(d.name) === plainName(r.name));
  return hit ? { ...r, lat: hit.lat, lng: hit.lng } : r;
}
