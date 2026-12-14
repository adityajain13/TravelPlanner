import { getSession } from "./auth";
import { API, error, json, type Env } from "./util";

/*
 * Places you've been without a trip in the app (the trips page counts them in its stats).
 * GET /api/visited → { places, updatedAt }   PUT /api/visited { places } → { updatedAt }
 * One small JSON file per account in R2.
 */

const MAX_BYTES = 200_000;

async function keyFor(email: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.toLowerCase()));
  return `visited/${[...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("")}.json`;
}

export async function handleVisited(req: Request, env: Env, url: URL): Promise<Response | null> {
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
