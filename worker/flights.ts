import { getSession } from "./auth";
import { API, error, json, type Env } from "./util";

/*
 *   GET /api/flights/status?number=AC1&date=2026-12-01[&from=YYZ]
 *     → {found: true, status, dep: {iata, scheduled, revised, terminal, gate, checkIn}, arr: {iata, scheduled, revised, terminal, gate, belt}}
 *     → {found: false}, or {off: true} until AERODATABOX_KEY is set
 *   `date` is the local departure date; times come back as local "YYYY-MM-DDTHH:MM".
 */

const UPSTREAM = "https://aerodatabox.p.rapidapi.com";
const HOST = "aerodatabox.p.rapidapi.com";
/** Shared by every device and trip, so one lookup serves them all for this long. */
const CACHE_SECONDS = 600;

type Point = {
  airport?: { iata?: unknown; name?: unknown };
  scheduledTime?: { utc?: unknown; local?: unknown };
  revisedTime?: { utc?: unknown; local?: unknown };
  terminal?: unknown;
  gate?: unknown;
  checkInDesk?: unknown;
  baggageBelt?: unknown;
};
export type Upstream = { status?: unknown; departure?: Point; arrival?: Point };

/** "2026-12-01 10:18+09:00" (or with a T) → "2026-12-01T10:18": the local wall time, no offset. */
export function localWall(s: unknown): string | undefined {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(typeof s === "string" ? s : "");
  return m ? `${m[1]}T${m[2]}` : undefined;
}

const text = (v: unknown): string | undefined => {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  return s ? s.slice(0, 40) : undefined;
};
const iata = (v: unknown): string | undefined => {
  const s = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(s) ? s : undefined;
};

/** The flight to report: the departure at `from` when that's in the list, else the first one. */
export function pickFlight(list: unknown, from?: string): Upstream | undefined {
  if (!Array.isArray(list)) return undefined;
  const flights = list.filter((f): f is Upstream => !!f && typeof f === "object");
  return flights.find((f) => from && iata(f.departure?.airport?.iata) === from) ?? flights[0];
}

export function compactFlight(f: Upstream) {
  const dep = f.departure;
  const arr = f.arrival;
  return {
    found: true as const,
    status: text(f.status),
    dep: {
      iata: iata(dep?.airport?.iata),
      scheduled: localWall(dep?.scheduledTime?.local),
      revised: localWall(dep?.revisedTime?.local),
      terminal: text(dep?.terminal),
      gate: text(dep?.gate),
      checkIn: text(dep?.checkInDesk),
    },
    arr: {
      iata: iata(arr?.airport?.iata),
      scheduled: localWall(arr?.scheduledTime?.local),
      revised: localWall(arr?.revisedTime?.local),
      terminal: text(arr?.terminal),
      gate: text(arr?.gate),
      belt: text(arr?.baggageBelt),
    },
  };
}

export async function handleFlights(req: Request, env: Env, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith(`${API}/flights/`)) return null;
  if (req.method !== "GET") return error(405, "GET only");
  if (!(await getSession(req, env))) return error(401, "Not logged in");
  if (!env.AERODATABOX_KEY) return json({ off: true });
  if (url.pathname !== `${API}/flights/status`) return error(404, "Not found");

  const number = (url.searchParams.get("number") ?? "").toUpperCase().replace(/\s+/g, "");
  const date = url.searchParams.get("date") ?? "";
  if (!/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(number) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return error(400, "Bad flight number or date");
  const from = (url.searchParams.get("from") ?? "").trim().toUpperCase();

  // The raw list for this flight and day is cached; `from` only picks which leg of it is reported
  const cacheKey = new Request(`https://flights.cache/${number}/${date}`);
  let raw: unknown;
  const hit = await caches.default.match(cacheKey);
  if (hit) raw = await hit.json().catch(() => undefined);
  if (raw === undefined) {
    let res: Response;
    try {
      res = await fetch(`${UPSTREAM}/flights/number/${number}/${date}?withAircraftImage=false&withLocation=false`, {
        headers: { "X-RapidAPI-Key": env.AERODATABOX_KEY, "X-RapidAPI-Host": HOST },
      });
    } catch {
      return error(502, "AeroDataBox unreachable");
    }
    if (res.status === 204 || res.status === 404) raw = [];
    else if (!res.ok) return error(502, `AeroDataBox ${res.status}`);
    else raw = await res.json().catch(() => []);
    await caches.default.put(cacheKey, json(raw, { headers: { "Cache-Control": `max-age=${CACHE_SECONDS}` } })).catch(() => undefined);
  }

  const f = pickFlight(raw, from || undefined);
  return f ? json(compactFlight(f)) : json({ found: false });
}
