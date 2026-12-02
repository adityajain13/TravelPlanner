import { getSession } from "./auth";
import { API, error, json, type Env } from "./util";
import { reimportMail } from "./email";

/*
 *   GET   /api/inbox          pending bookings imported from email
 *   GET   /api/inbox?all=1    every forwarded booking (any status), for the "imported emails" list
 *   PATCH /api/inbox/:id      {status?: "added" | "dismissed" | "pending", trip_id?: string | null}
 *   DELETE /api/inbox/:id     forget a forwarded booking entirely
 *   GET   /api/inbox/:id/mail the original email it came from (kept since mail storage began)
 *   GET   /api/inbox/deleted           kept emails from the last 90 days with no inbox rows left (deleted), newest first
 *   POST  /api/inbox/reimport/:mailId  {trip_id?} run the import again on a kept email → {saved}
 */
/** Trips the user can edit without owning them (a bound email parameter). */
const EDITABLE = "SELECT trip_id FROM trip_members WHERE email = ? AND role = 'edit'";

export async function handleInbox(req: Request, env: Env, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith(`${API}/inbox`)) return null;
  const session = await getSession(req, env);
  if (!session) return error(401, "Not logged in");
  const [id = "", sub] = url.pathname.slice(`${API}/inbox/`.length).split("/");
  if (sub === "mail" && id && req.method === "GET") return inboxMail(env, session.email, id);
  if (id === "deleted" && !sub && req.method === "GET") return deletedMail(env, session.email);
  if (id === "reimport" && sub && req.method === "POST") return reimport(req, env, session.email, sub);
  if (sub) return error(404, "Not found");

  if (!id && req.method === "GET") {
    const all = url.searchParams.get("all") === "1";
    const { results } = await env.DB.prepare(
      `SELECT id, trip_id, subject, booking, created_at, status FROM inbox WHERE (owner = ? OR trip_id IN (${EDITABLE})) ${all ? "" : "AND status = 'pending'"} ORDER BY created_at DESC LIMIT 200`,
    )
      .bind(session.email, session.email)
      .all<{ id: string; trip_id: string | null; subject: string; booking: string; created_at: number; status: string }>();
    return json({ items: results.map((r) => ({ ...r, booking: JSON.parse(r.booking) })) });
  }

  if (id && req.method === "PATCH") {
    const body = (await req.json().catch(() => ({}))) as { status?: string; trip_id?: string | null };
    if (body.status && !["added", "dismissed", "pending"].includes(body.status)) return error(400, "Bad status");
    if (body.trip_id) {
      const own = await env.DB.prepare(`SELECT 1 FROM trips WHERE id = ? AND (owner = ? OR id IN (${EDITABLE}))`).bind(body.trip_id, session.email, session.email).first();
      if (!own) return error(403, "Not your trip");
    }
    const r = await env.DB.prepare(
      `UPDATE inbox SET status = COALESCE(?, status), trip_id = CASE WHEN ? THEN ? ELSE trip_id END WHERE id = ? AND (owner = ? OR trip_id IN (${EDITABLE}))`,
    )
      .bind(body.status ?? null, "trip_id" in body ? 1 : 0, body.trip_id ?? null, id, session.email, session.email)
      .run();
    if (!r.meta.changes) return error(404, "Not found");
    return json({ ok: true });
  }
  if (id && req.method === "DELETE") {
    const r = await env.DB.prepare(`DELETE FROM inbox WHERE id = ? AND (owner = ? OR trip_id IN (${EDITABLE}))`).bind(id, session.email, session.email).run();
    if (!r.meta.changes) return error(404, "Not found");
    return json({ ok: true });
  }
  return error(404, "Not found");
}

/** Kept emails whose inbox rows were all deleted, from the last 90 days. The trip id is accepted for symmetry; mail has no trip. */
async function deletedMail(env: Env, email: string): Promise<Response> {
  const since = Date.now() - 90 * 86_400_000;
  const { results } = await env.DB.prepare(
    `SELECT id, subject, sender, received_at FROM mail
      WHERE owner = ? AND received_at > ? AND NOT EXISTS (SELECT 1 FROM inbox WHERE mail_id = mail.id)
      ORDER BY received_at DESC LIMIT 50`,
  )
    .bind(email, since)
    .all<{ id: string; subject: string | null; sender: string | null; received_at: number }>();
  return json({ items: results });
}

/** Runs the import again on a kept email (its bookings were deleted), for one trip or the owner's trips. */
async function reimport(req: Request, env: Env, email: string, mailId: string): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { trip_id?: string | null };
  const mail = await env.DB.prepare("SELECT 1 FROM mail WHERE id = ? AND owner = ?").bind(mailId, email).first();
  if (!mail) return error(404, "Not found");
  if (body.trip_id) {
    const own = await env.DB.prepare(`SELECT 1 FROM trips WHERE id = ? AND (owner = ? OR id IN (${EDITABLE}))`).bind(body.trip_id, email, email).first();
    if (!own) return error(403, "Not your trip");
  }
  // Each run calls Claude: one per mail a minute
  const recent = await env.DB.prepare("SELECT 1 FROM inbox WHERE mail_id = ? AND created_at > ? LIMIT 1").bind(mailId, Date.now() - 60_000).first();
  if (recent) return error(429, "Imported a moment ago. Wait a minute and try again.");
  try {
    return json({ saved: await reimportMail(env, email, mailId, body.trip_id ?? null) });
  } catch (e) {
    console.error("reimport failed", e);
    return error(502, (e as Error).message || "Couldn't import that email.");
  }
}

/** The forwarded email behind a booking: anyone who can see the booking (owner, trip editor, or the forwarder). */
async function inboxMail(env: Env, email: string, id: string): Promise<Response> {
  const row = await env.DB.prepare(
    `SELECT m.id AS mail_id, m.archived, m.subject, m.sender, m.received_at, m.html, m.text, m.attachments
       FROM inbox i JOIN mail m ON m.id = i.mail_id
      WHERE i.id = ? AND (i.owner = ? OR json_extract(i.booking, '$.forwarded_by') = ? OR i.trip_id IN (${EDITABLE}))`,
  )
    .bind(id, email, email, email)
    .first<{ mail_id: string; archived: number; subject: string | null; sender: string | null; received_at: number; html: string | null; text: string | null; attachments: string | null }>();
  if (!row) return error(404, "not kept");
  let content = { html: row.html, text: row.text, attachments: row.attachments };
  if (row.archived) {
    // Moved to R2 by the daily archive (worker/archive.ts): same fields, stored as one JSON object
    const obj = await env.ARCHIVE.get(`mail/${row.mail_id}.json`);
    if (!obj) return error(404, "not kept");
    content = (await obj.json()) as typeof content;
  }
  // The stored email never changes, so the browser may keep it for an hour
  return json(
    { subject: row.subject, sender: row.sender, received_at: row.received_at, html: content.html, text: content.text, attachments: JSON.parse(content.attachments ?? "[]") },
    { headers: { "Cache-Control": "private, max-age=3600" } },
  );
}
