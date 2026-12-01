import { dtf } from "./intl";
import type { Reservation } from "./trips";

/*
 * Airports for flight bookings: IATA code → [lat, lng, name, city], from OpenFlights
 * (openflights.org, ODbL). ~150 KB gzipped, so it's a separate chunk loaded only for trips with flights.
 */
export type AirportRow = [number, number, string, string, string?]; // lat, lng, name, city, IANA time zone
export type AirportDb = Record<string, AirportRow>;

let cache: Promise<AirportDb> | null = null;
let loaded: AirportDb | null = null;
// Fetched as a plain .json file: JSON.parse is far faster than evaluating the same data as a JS module
export const loadAirports = () =>
  (cache ??= import("../data/airports.json?url")
    .then((m) => fetch(m.default))
    .then((r) => r.json() as Promise<AirportDb>)
    .then((db) => (loaded = db)));
/** The airport table if it has been loaded (the trip page loads it when a trip has flights). */
export const airportsNow = () => loaded;

export interface Airport {
  code: string;
  lat: number;
  lng: number;
  name: string;
  city: string;
  tz?: string;
}

const codesIn = (s: string | undefined, db: AirportDb) => [...(s ?? "").matchAll(/\b([A-Z]{3})\b/g)].map((m) => m[1]).filter((c) => db[c]);

/** Main airport for cities with several, when a booking names only the city. */
const PRIMARY: Record<string, string> = {
  toronto: "YYZ", montreal: "YUL", vancouver: "YVR", london: "LHR", paris: "CDG", "new york": "JFK", chicago: "ORD",
  washington: "IAD", tokyo: "HND", osaka: "KIX", sapporo: "CTS", seoul: "ICN", shanghai: "PVG", beijing: "PEK",
  bangkok: "BKK", istanbul: "IST", milan: "MXP", rome: "FCO", stockholm: "ARN", berlin: "BER", moscow: "SVO",
  "sao paulo": "GRU", "buenos aires": "EZE", taipei: "TPE", dubai: "DXB", houston: "IAH", dallas: "DFW",
};
let byCity: Map<string, string[]> | null = null;
/** A city name ("Calgary", "Toronto, ON") → its airport, if there's one obvious one. */
function cityCode(s: string | undefined, db: AirportDb) {
  const city = (s ?? "").split(/[,(]/)[0].trim().toLowerCase();
  if (!city) return undefined;
  if (PRIMARY[city]) return PRIMARY[city];
  if (!byCity) {
    byCity = new Map();
    for (const [code, row] of Object.entries(db)) {
      const k = row[3]?.toLowerCase();
      if (k) byCity.set(k, [...(byCity.get(k) ?? []), code]);
    }
  }
  const hits = byCity.get(city);
  return hits?.length === 1 ? hits[0] : undefined;
}

/** Departure and arrival airports of a flight booking, from its from/to fields or its title ("Tokyo NRT → Osaka KIX"). */
export function flightAirports(r: Reservation, db: AirportDb): [Airport, Airport] | null {
  if (r.type !== "flight") return null;
  let from: string | undefined = codesIn(r.from, db)[0];
  let to: string | undefined = codesIn(r.to, db)[0];
  if (!from || !to) {
    // Title: codes on either side of the arrow
    const [a, b] = r.title.split(/→|->|–| to /);
    from ??= codesIn(a, db).at(-1);
    to ??= codesIn(b, db)[0];
    // Only city names: "WS 629 Toronto → Calgary"
    from ??= cityCode(r.from, db) ?? cityCode(a?.replace(/^\s*[A-Z0-9]{2}\s?\d{1,4}\s+/, ""), db);
    to ??= cityCode(r.to, db) ?? cityCode(b, db);
  }
  if (!from || !to || from === to) return null;
  const mk = (code: string): Airport => {
    const [lat, lng, name, city, tz] = db[code];
    return { code, lat, lng, name, city, tz: tz || undefined };
  };
  return [mk(from), mk(to)];
}

/**
 * A flight drawn the way airline maps do: a gentle arc bowed to one side of the straight line
 * (in lng/lat, wrapped across the antimeridian so Pacific flights don't cross the whole map).
 */
export function flightArc(a: { lat: number; lng: number }, b: { lat: number; lng: number }, steps = 48): [number, number][] {
  let bl = b.lng;
  if (bl - a.lng > 180) bl -= 360;
  else if (a.lng - bl > 180) bl += 360;
  const dx = bl - a.lng;
  const dy = b.lat - a.lat;
  const len = Math.hypot(dx, dy);
  // Control point: midpoint pushed out perpendicular, toward the pole (like a great circle looks)
  const bow = len * 0.22;
  let nx = -dy / (len || 1);
  let ny = dx / (len || 1);
  if ((a.lat + b.lat) / 2 >= 0 ? ny < 0 : ny > 0) (nx = -nx), (ny = -ny);
  const cx = (a.lng + bl) / 2 + nx * bow;
  const cy = (a.lat + b.lat) / 2 + ny * bow;
  const out: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push([u * u * a.lng + 2 * u * t * cx + t * t * bl, u * u * a.lat + 2 * u * t * cy + t * t * b.lat]);
  }
  return out;
}

/** Minutes a zone is ahead of UTC at a given instant. */
function zoneOffset(ms: number, tz: string) {
  const p = Object.fromEntries(
    dtf("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(ms)
      .map((x) => [x.type, x.value]),
  );
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ms / 60000) * 60000) / 60000;
}

/** A local date + time at a place → the real instant (ms). Without a zone, the longitude's rough offset. */
export function localToUtc(date: string, time: string | undefined, where: { tz?: string; lng: number }) {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = (time && /^\d{1,2}:\d{2}/.test(time) ? time : "12:00").split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  if (!where.tz) return guess - Math.round(where.lng / 15) * 3600000;
  try {
    const first = guess - zoneOffset(guess, where.tz) * 60000;
    return guess - zoneOffset(first, where.tz) * 60000;
  } catch {
    return guess - Math.round(where.lng / 15) * 3600000;
  }
}

/**
 * When a flight really leaves or lands (ms since epoch), using each airport's own time zone, so
 * Tokyo 18:30 → Calgary 12:30 sorts before Calgary 14:30 → Toronto. Undefined until airports load.
 */
export function flightInstant(r: Reservation, which: "dep" | "arr") {
  const db = loaded;
  if (!db || r.type !== "flight") return undefined;
  const ends = flightAirports(r, db);
  // The live (revised) local time when the flight has one, so delays move it in the day's order
  const live = which === "dep" ? r.live?.depAt : r.live?.arrAt;
  const at = live && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(live) ? live : undefined;
  const date = at ? at.slice(0, 10) : which === "dep" ? r.startDate : (r.endDate ?? r.startDate);
  const time = at ? at.slice(11) : which === "dep" ? r.startTime : r.endTime;
  if (!ends || !date) return undefined;
  return localToUtc(date, time, ends[which === "dep" ? 0 : 1]);
}

/**
 * Real instant of any booking's start/end that crosses time zones: flights by their airports,
 * trains/buses/cars by their looked-up stations (fromAt/toAt). Undefined when not known.
 */
export function travelInstant(r: Reservation, which: "dep" | "arr") {
  if (r.type === "flight") return flightInstant(r, which);
  const end = which === "dep" ? r.fromAt : r.toAt;
  const text = which === "dep" ? r.from : r.to;
  const date = which === "dep" ? r.startDate : (r.endDate ?? r.startDate);
  if (!end || !date || end.q !== (text ?? "").trim()) return undefined;
  return localToUtc(date, which === "dep" ? r.startTime : r.endTime, end);
}

/** IANA time zone at a point (the lookup table loads on first use). */
export async function zoneAt(lat: number, lng: number): Promise<string | undefined> {
  try {
    const { default: tzlookup } = await import("@photostructure/tz-lookup");
    return tzlookup(lat, lng);
  } catch {
    return undefined;
  }
}
