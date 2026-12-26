import { roleFor } from "./trips";
import { API, error, isValidTripId, json, type Env } from "./util";

/*
 * The day-card map pictures, saved with the trip (session or ?share=token, like sync):
 *   GET  /api/daymaps/:trip?theme=dark → { maps: [{ key, url, pts }] }   anyone who can open the trip
 *   POST /api/daymaps/:trip { key, url, pts }                            editors only
 * They live in their own table, not the trip document: that is one stored value with a 2 MB limit.
 */

const MAX_URL = 250_000;
const MAX_PER_TRIP = 300;
const THEME = /^(dark|amoled|light)$/;
const KEY = /^(dark|amoled|light)\|[\d.,;-]{3,6000}$/;
const PICTURE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;

const isPoints = (v: unknown): v is [number, number][] =>
  Array.isArray(v) && v.length > 0 && v.length <= 400 && v.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Number.isFinite(n)));

export async function handleDayMaps(req: Request, env: Env, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith(`${API}/daymaps/`)) return null;
  const id = url.pathname.slice(`${API}/daymaps/`.length);
  if (!isValidTripId(id)) return error(400, "Bad trip id");
  const role = await roleFor(req, env, url, id);
  if (!role) return error(403, "No access to this trip");

  if (req.method === "GET") {
    const theme = url.searchParams.get("theme") ?? "";
    if (!THEME.test(theme)) return error(400, "Bad theme");
    const { results } = await env.DB.prepare("SELECT key, url, pts FROM day_maps WHERE trip_id = ? AND key >= ? AND key < ? ORDER BY created_at DESC LIMIT 100")
      .bind(id, `${theme}|`, `${theme}}`)
      .all<{ key: string; url: string; pts: string }>();
    return json({ maps: results.map((r) => ({ key: r.key, url: r.url, pts: JSON.parse(r.pts) })) });
  }

  if (req.method !== "POST") return error(405, "GET or POST only");
  if (role !== "edit") return error(403, "No edit access to this trip");
  const b = (await req.json().catch(() => null)) as { key?: unknown; url?: unknown; pts?: unknown } | null;
  if (typeof b?.key !== "string" || !KEY.test(b.key) || !isPoints(b.pts)) return error(400, "Bad map");
  if (typeof b.url !== "string" || b.url.length > MAX_URL || !PICTURE.test(b.url)) return error(400, "Bad picture");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO day_maps (trip_id, key, url, pts, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (trip_id, key) DO UPDATE SET url = excluded.url, pts = excluded.pts, created_at = excluded.created_at").bind(id, b.key, b.url, JSON.stringify(b.pts), Date.now()),
    // Pictures of days as they used to be fall off the end
    env.DB.prepare("DELETE FROM day_maps WHERE trip_id = ?1 AND key NOT IN (SELECT key FROM day_maps WHERE trip_id = ?1 ORDER BY created_at DESC LIMIT ?2)").bind(id, MAX_PER_TRIP),
  ]);
  return json({ ok: true });
}
