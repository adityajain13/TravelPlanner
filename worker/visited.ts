import { getSession } from "./auth";
import { access } from "./trips";
import { distanceKm } from "./geocode";
import { API, error, isValidTripId, json, type Env } from "./util";

/*
 * Places you've been without a trip in the app (the trips page counts them in its stats).
 * GET /api/visited → { places, updatedAt }   PUT /api/visited { places } → { updatedAt }
 * One small JSON file per account in R2.
 */

const MAX_BYTES = 1_000_000;

async function keyFor(email: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.toLowerCase()));
  return `visited/${[...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("")}.json`;
}

/*
 * GET /api/visited/cities?trips=a,b → { cities: { [tripId]: {name, cc, lat, lng, at}[] }, complete }
 * The cities and towns each trip's pinned stops are in, worked out here from the trip itself (so it
 * doesn't depend on the device reaching the map service). Stops within 12 km share one lookup; each
 * area is looked up once and remembered per trip in R2. A call makes at most LOOKUPS map requests;
 * when there's more to do it says complete: false and the page asks again.
 */
const CLUSTER_KM = 12;
const LOOKUPS = 15; // up to three requests each: inside the 50 outbound requests a Worker call may make
const UA = { "User-Agent": "travelplanner/1.0 (https://adityajain.ca/travelplanner)" };

type City = { name: string; cc?: string };
/** lat/lng: its first group of stops; at: every group of stops there, as [lat, lng]. */
type Found = City & { lat: number; lng: number; at: [number, number][] };
type Spots = Record<string, City | null>; // "lat,lng" (2 dp) → city, null = nothing named there

function clusters(pts: number[][]): number[][] {
  const groups: number[][][] = [];
  for (const p of pts) {
    const g = groups.find((grp) => distanceKm(grp[0], p) <= CLUSTER_KM);
    if (g) g.push(p);
    else groups.push([p]);
  }
  return groups.map((g) => [g.reduce((s, p) => s + p[0], 0) / g.length, g.reduce((s, p) => s + p[1], 0) / g.length]);
}

/** The city, town or village a spot is in, never a county, state or province. */
async function lookup([lng, lat]: number[]): Promise<City | null | undefined> {
  // Photon first, Nominatim when Photon is down; undefined = both failed (try again next time)
  try {
    const ask = async (extra: string) => {
      const r = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&limit=1&lang=en${extra}`, { headers: UA, signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw new Error(`Photon ${r.status}`);
      return ((await r.json()) as { features?: { properties?: Record<string, unknown> }[] }).features?.[0]?.properties;
    };
    const text = (...vs: unknown[]) => vs.find((v): v is string => typeof v === "string" && v.trim() !== "");
    let p = await ask("");
    let name = text(p?.city, p?.town, p?.village);
    // Out in the country: the closest town or village within 40 km
    if (!name) (p = await ask("&layer=city&radius=40")), (name = text(p?.name));
    return p && name ? { name: name.trim(), cc: typeof p.countrycode === "string" ? p.countrycode.toLowerCase() : undefined } : null;
  } catch {
    /* fall through to Nominatim */
  }
  try {
    const q = new URLSearchParams({ lat: String(lat), lon: String(lng), format: "jsonv2", zoom: "10", "accept-language": "en" });
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?${q}`, { headers: UA, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return undefined;
    const a = ((await r.json()) as { address?: Record<string, string> }).address;
    const name = a && (a.city ?? a.town ?? a.village ?? a.municipality);
    return name ? { name, cc: a?.country_code?.toLowerCase() } : null;
  } catch {
    return undefined;
  }
}

async function tripCities(req: Request, env: Env, url: URL): Promise<Response> {
  const s = await getSession(req, env);
  if (!s) return error(401, "Sign in");
  const ids = (url.searchParams.get("trips") ?? "").split(",").filter(isValidTripId).slice(0, 40);
  let budget = LOOKUPS;
  let complete = true;
  const out: Record<string, Found[]> = {};
  const stops: Record<string, unknown[]> = {};
  for (const id of ids) {
    if (!(await access(env, s, id))) continue;
    const snap = await env.TRIP_ROOM.get(env.TRIP_ROOM.idFromName(id)).read();
    const pts = snap.sections.filter((x) => x.key.startsWith("day:")).flatMap((x) => x.items).filter((it) => it.lat != null && it.lng != null).map((it) => [it.lng!, it.lat!]);
    // The stops themselves too, for a device that never opened this trip
    stops[id] = snap.sections
      .filter((x) => x.key.startsWith("day:"))
      .flatMap((x) => x.items as unknown as Record<string, unknown>[])
      .filter((it) => it.kind === "place" && !it.waypoint && !it.restAt && it.lat != null && it.lng != null)
      .map((it) => ({ name: it.name, lat: it.lat, lng: it.lng, type: it.category, group: it.groupOverride, priced: !!(it.google as { priceLevel?: string } | undefined)?.priceLevel }));
    const key = `cities-v2/${id}.json`;
    const obj = await env.ARCHIVE.get(key);
    const spots: Spots = obj ? ((await obj.json()) as Spots) : {};
    let changed = false;
    const found: Found[] = [];
    for (const c of clusters(pts)) {
      const k = `${c[1].toFixed(2)},${c[0].toFixed(2)}`;
      if (!(k in spots)) {
        if (budget <= 0) {
          complete = false;
          continue;
        }
        budget--;
        const hit = await lookup(c);
        if (hit === undefined) {
          complete = false;
          continue;
        }
        spots[k] = hit;
        changed = true;
      }
      const hit = spots[k];
      if (!hit) continue;
      const known = found.find((f) => f.cc === hit.cc && f.name.toLowerCase() === hit.name.toLowerCase());
      if (known) known.at.push([c[1], c[0]]);
      else found.push({ ...hit, lat: c[1], lng: c[0], at: [[c[1], c[0]]] });
    }
    if (changed) await env.ARCHIVE.put(key, JSON.stringify(spots), { httpMetadata: { contentType: "application/json" } });
    out[id] = found;
  }
  return json({ cities: out, stops, complete });
}

export async function handleVisited(req: Request, env: Env, url: URL): Promise<Response | null> {
  if (url.pathname === `${API}/visited/cities`) return tripCities(req, env, url);
  if (url.pathname !== `${API}/visited`) return null;
  const s = await getSession(req, env);
  if (!s) return error(401, "Sign in");
  const key = await keyFor(s.email);
  if (req.method === "GET") {
    const obj = await env.ARCHIVE.get(key);
    return json(obj ? JSON.parse(await obj.text()) : { places: [], updatedAt: 0 });
  }
  if (req.method === "PUT") {
    const text = await req.text();
    if (text.length > MAX_BYTES) return error(413, "Too many places");
    const body = JSON.parse(text || "null") as { places?: unknown } | null;
    if (!body || !Array.isArray(body.places)) return error(400, "Expected { places: [] }");
    const updatedAt = Date.now();
    await env.ARCHIVE.put(key, JSON.stringify({ places: body.places, updatedAt }), { httpMetadata: { contentType: "application/json" } });
    return json({ updatedAt });
  }
  return error(405, "GET or PUT");
}
