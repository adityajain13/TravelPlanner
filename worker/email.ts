import { askWithTool } from "./claude";
import { evenGroupCosts, splitPassengers } from "./passengers";
import PostalMime from "postal-mime";
import { sendMail, type Env } from "./util";
import { canLogin } from "./auth";
import { DETAILS_SCHEMA, formatBookingNotes } from "./bookingNotes";

/*
 * trips@adityajain.ca → Email Routing → this handler.
 * Only mail from an allow-listed sender is processed (you forward bookings from your Gmail).
 * Claude extracts bookings into structured JSON and picks the matching trip; results land in
 * the D1 `inbox` table for review in the app, and a short receipt is emailed back.
 */

export interface Booking {
  type: "flight" | "hotel" | "train" | "bus" | "car" | "restaurant" | "activity" | "other";
  title: string; // e.g. "Air Canada AC1 YYZ → HND"
  confirmation?: string;
  start_date?: string; // YYYY-MM-DD, local to the place
  start_time?: string; // HH:MM
  end_date?: string;
  end_time?: string;
  location_name?: string; // hotel/restaurant name, departure station/airport
  address?: string;
  from?: string;
  to?: string;
  notes?: string; // standardized: one "**Label:** value" line per detail (see bookingNotes.ts)
  details?: Record<string, string>;
  traveler?: string; // passenger / guest name
  cost?: number; // total paid / due for this booking
  currency?: string; // ISO 4217
  change?: "new" | "update" | "cancel"; // update/cancel: the email changes or cancels a booking already on the trip
}

interface TripRow {
  id: string;
  title: string;
  destination: string | null;
  start_date: string | null;
  end_date: string | null;
}

const MAX_CHARS = 40_000;

const TOOL = {
  name: "record_bookings",
  description: "Record every travel booking found in the email.",
  input_schema: {
    type: "object",
    properties: {
      bookings: {
        type: "array",
        description: "One entry per booking. A round trip is two flights; a multi-leg itinerary is one entry per leg. Empty if the email contains no booking.",
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: ["flight", "hotel", "train", "bus", "car", "restaurant", "activity", "other"] },
            title: { type: "string", description: 'Short label for an itinerary, e.g. "AC1 Toronto → Tokyo Haneda", "Hotel Granvia Kyoto", "Nozomi 21 Tokyo → Kyoto", "Nintendo Museum". No order/purchase/confirmation numbers in the title (they go in confirmation).' },
            confirmation: { type: "string" },
            start_date: { type: "string", description: "YYYY-MM-DD in the local time of the place (departure, check-in, reservation)." },
            start_time: { type: "string", description: "HH:MM 24h local time." },
            end_date: { type: "string", description: "YYYY-MM-DD (arrival, check-out)." },
            end_time: { type: "string", description: "HH:MM 24h local time." },
            location_name: { type: "string", description: "Hotel/venue name, or departure airport/station." },
            address: { type: "string" },
            from: { type: "string", description: "Departure city/station. For flights include the airport's IATA code, e.g. \"Toronto (YYZ)\"." },
            to: { type: "string", description: "Arrival city/station. For flights include the IATA code, e.g. \"Osaka (KIX)\"." },
            details: DETAILS_SCHEMA,
            notes: { type: "string", description: "Only useful extras that fit none of the details fields; short. Usually empty." },
            traveler: { type: "string", description: "Passenger or guest name this booking is for, as printed (e.g. \"Aditya Jain\"). One booking entry per passenger when the email lists several." },
            cost: { type: "number", description: "Price as a plain number (taxes and fees included), if shown anywhere in the email or attachments. When one price covers several legs or segments (connections, round trips), put it on the FIRST leg only and leave cost out of the others, unless per-leg prices are printed." },
            currency: { type: "string", description: "ISO 4217 code of cost, e.g. CAD, JPY, EUR. Infer from symbols and the booking site (¥ on a Japanese site = JPY)." },
            change: {
              type: "string",
              enum: ["new", "update", "cancel"],
              description: "update when the email changes an existing booking (new time, date, flight, seat, gate, room, pickup…) — e.g. schedule change, rebooking, modification; cancel when it cancels it; otherwise new.",
            },
          },
          required: ["type", "title"],
        },
      },
      trip_id: { type: ["string", "null"], description: "id of the trip these bookings belong to, from the provided list, or null if none fits." },
      summary: { type: "string", description: "One sentence describing what was found, for the receipt email." },
    },
    required: ["bookings", "trip_id", "summary"],
  },
};

export interface Attachment {
  filename: string;
  mimeType: string;
  base64: string;
}

async function extract(env: Env, subject: string, body: string, trips: TripRow[], pdfs: Attachment[] = []) {
  const tripList = trips.length
    ? trips.map((t) => `- id ${t.id}: "${t.title}" (${t.destination ?? "?"}, ${t.start_date} → ${t.end_date})`).join("\n")
    : "(no trips yet)";
  const prompt = `Today is ${new Date().toISOString().slice(0, 10)}. Extract the travel bookings from this forwarded email and match them to a trip.

Trips:
${tripList}

Pick the trip whose dates and destination fit the bookings (allow a few days either side for travel days). If none fits, use null.
Set each booking's "change": "update" when the email changes or reschedules a booking that was already made (schedule change, rebooking, new time or flight), "cancel" when it cancels one, otherwise "new".
Include each booking's total price (cost + currency) when it appears in the email or any attached PDF (receipts, e-tickets, invoices).
Passengers and guests: one booking entry per person. If a flight, train or bus lists two passengers, return two entries with the same trip details, each with exactly one name in "traveler" (never "A, B" or "A and B" in one entry); that person's seat, ticket number, baggage and loyalty number go in their own entry. Price: when the email shows a per-person price (e.g. "$1,069.08 each"), put that on every person's entry, never the group total; only when there is just one total for the group, put it on the first person's entry and leave the others without a cost.

Subject: ${subject}

${body.slice(0, MAX_CHARS)}`;

  // Attached PDFs (e-tickets, invoices) are read too: often the only place the price is
  const r = await askWithTool<{ bookings: Booking[]; trip_id: string | null; summary: string }>(env, {
    model: env.EXTRACT_MODEL || "claude-haiku-5-5",
    maxTokens: 3000,
    tool: TOOL,
    content: [
      ...pdfs.map((a) => ({ type: "document", source: { type: "base64", media_type: "application/pdf", data: a.base64 }, title: a.filename })),
      { type: "text", text: prompt },
    ],
  });
  if (r.fail) throw new Error(`Claude API ${r.fail}`);
  const out = r.input;
  if (!out) throw new Error("No structured output");
  const valid = new Set(trips.map((t) => t.id));
  dedupeLegCosts(out.bookings);
  // Same layout for every import: details in a fixed order per type, then any other notes
  for (const b of out.bookings) {
    b.notes = formatBookingNotes(b.type, b.details, b.notes);
    delete b.details;
  }
  return { ...out, trip_id: out.trip_id && valid.has(out.trip_id) ? out.trip_id : null };
}

/**
 * One fare covering several legs: the model sometimes repeats the total on every leg. Keep it on
 * the earliest leg per traveler and drop the copies, so the budget counts it once.
 */
function dedupeLegCosts(bookings: Booking[]) {
  const seen = new Map<string, Booking>();
  const order = [...bookings].sort((a, b) => `${a.start_date ?? ""}${a.start_time ?? ""}`.localeCompare(`${b.start_date ?? ""}${b.start_time ?? ""}`));
  for (const b of order) {
    if (b.cost == null || !["flight", "train", "bus"].includes(b.type)) continue;
    const key = `${b.type}|${(b.traveler ?? "").toLowerCase()}|${b.cost}|${b.currency ?? ""}`;
    if (seen.has(key)) delete b.cost;
    else seen.set(key, b);
  }
}

/** Up to 3 PDF attachments, 4 MB each (keeps the request small and cheap). */
function pdfAttachments(parsed: { attachments?: { filename?: string | null; mimeType?: string; content: ArrayBuffer | string | Uint8Array }[] }): Attachment[] {
  const out: Attachment[] = [];
  for (const a of parsed.attachments ?? []) {
    const isPdf = a.mimeType === "application/pdf" || /\.pdf$/i.test(a.filename ?? "");
    if (!isPdf || out.length >= 3) continue;
    const bytes = typeof a.content === "string" ? new TextEncoder().encode(a.content) : a.content instanceof Uint8Array ? a.content : new Uint8Array(a.content);
    if (bytes.byteLength > 4 * 1024 * 1024) continue;
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    out.push({ filename: a.filename ?? "attachment.pdf", mimeType: "application/pdf", base64: btoa(bin) });
  }
  return out;
}

/** HTML → readable text, enough for extraction (booking emails are mostly tables). */
function htmlToText(html: string) {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|table)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n");
}

async function reply(env: Env, to: string, subject: string, text: string) {
  try {
    await sendMail(env, { to, subject, text });
  } catch (e) {
    console.error("receipt failed", e);
  }
}

const APP_URL = "https://adityajain.ca/travelplanner/";

/** Who the mail is for, or null after rejecting the sender. */
async function authorize(message: ForwardableEmailMessage, env: Env, sender: string, allowed: string[], tag: string | undefined): Promise<string | null> {
  // trips+<id>@: from the trip's owner, an editor on it, or someone on its "who can forward" list;
  // bookings then land in the owner's inbox for that trip.
  if (tag) {
    const trip = await env.DB.prepare("SELECT id, owner FROM trips WHERE lower(id) = ?").bind(tag).first<{ id: string; owner: string }>();
    const ok =
      trip &&
      (trip.owner === sender ||
        (await env.DB.prepare("SELECT 1 FROM trip_members WHERE trip_id = ? AND email = ? AND role = 'edit'").bind(trip.id, sender).first()) ||
        (await env.DB.prepare("SELECT 1 FROM trip_senders WHERE trip_id = ? AND email = ?").bind(trip.id, sender).first()));
    if (!ok) {
      message.setReject("You can't forward to this trip. Ask the trip owner to add your address.");
      return null;
    }
    return trip!.owner;
  }
  // Untagged mail: from anyone with an account, matched against their own trips.
  if (!allowed.includes(sender) && !(await canLogin(env, sender))) {
    message.setReject("This address only accepts mail from Atlas Journeys users. Ask the trip owner to add you, then send to the trip's own address.");
    return null;
  }
  return sender;
}

async function readMail(message: ForwardableEmailMessage) {
  const raw = await new Response(message.raw).arrayBuffer();
  const parsed = await PostalMime.parse(raw);
  const subject = (parsed.subject ?? "").replace(/^(fwd?|fw):\s*/i, "").trim();
  const body = (parsed.text?.trim() || htmlToText(parsed.html ?? "")).trim();
  return { parsed, subject, body };
}
type Mail = Awaited<ReturnType<typeof readMail>>;
type Extracted = Awaited<ReturnType<typeof extract>>;

/** The owner's trips the model may match against; a guest only sees the trip they were invited to. */
async function tripsFor(env: Env, owner: string, sender: string, tag: string | undefined): Promise<TripRow[]> {
  const { results: trips } = await env.DB.prepare(
    "SELECT id, title, destination, start_date, end_date FROM trips WHERE owner = ? AND title IS NOT NULL ORDER BY start_date",
  )
    .bind(owner)
    .all<TripRow>()
    .then((r) => ({ results: owner === sender ? r.results : r.results.filter((t) => t.id.toLowerCase() === tag) }));
  return trips;
}

/** Runs the extraction; on failure, tells the sender and returns null. */
async function extractBookings(env: Env, sender: string, mail: Mail, trips: TripRow[], pinned: TripRow | undefined): Promise<Extracted | null> {
  try {
    const out = await extract(env, mail.subject, mail.body, pinned ? [pinned] : trips, pdfAttachments(mail.parsed));
    if (pinned) out.trip_id = pinned.id;
    return out;
  } catch (e) {
    console.error(e);
    await reply(env, sender, `Couldn't read: ${mail.subject}`, `Something went wrong reading that email (${(e as Error).message}). Try forwarding it again later.`);
    return null;
  }
}

const sizeOf = (c: ArrayBuffer | string | Uint8Array) => (typeof c === "string" ? new TextEncoder().encode(c).byteLength : c.byteLength);

/**
 * Keeps the original email so a booking can show where it came from. Best effort: a failure is
 * logged and the import goes on without it (null).
 */
async function saveMail(env: Env, owner: string, sender: string, subject: string, mail: Mail): Promise<string | null> {
  const id = crypto.randomUUID();
  try {
    const attachments = (mail.parsed.attachments ?? []).map((a) => ({ filename: a.filename ?? "attachment", mimeType: a.mimeType, size: sizeOf(a.content) }));
    await env.DB.prepare("INSERT INTO mail (id, owner, subject, sender, received_at, html, text, attachments) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, owner, subject, sender, Date.now(), capBytes(mail.parsed.html, 1_300_000), capBytes(mail.parsed.text, 400_000), JSON.stringify(attachments))
      .run();
    return id;
  } catch (e) {
    console.error("mail not kept", e);
    return null;
  }
}

/** Parks the extracted bookings in the inbox as pending, for review in the app. */
async function saveBookings(env: Env, owner: string, sender: string, subject: string, out: Extracted, mailId: string | null) {
  const now = Date.now();
  await env.DB.batch(
    out.bookings.map((b) =>
      env.DB.prepare("INSERT INTO inbox (id, owner, trip_id, status, subject, booking, created_at, mail_id) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)").bind(
        crypto.randomUUID(),
        owner,
        out.trip_id,
        subject,
        JSON.stringify(owner === sender ? b : { ...b, forwarded_by: sender }),
        now,
        mailId,
      ),
    ),
  );
}

async function sendReceipt(env: Env, sender: string, owner: string, trips: TripRow[], out: Extracted) {
  const trip = trips.find((t) => t.id === out.trip_id);
  const where = trip ? `in "${trip.title}"` : "in your inbox (no matching trip, so pick one in the app)";
  // ?review=1 makes the app open the bookings for review (the trip's itinerary, or the unmatched sheet on Home)
  const reviewUrl = trip ? `${APP_URL}trip/${trip.id}?review=1` : `${APP_URL}?review=1`;
  await reply(
    env,
    sender,
    `Got it: ${out.bookings.length} booking${out.bookings.length > 1 ? "s" : ""} ready to review`,
    `${out.summary}\n\nThey're waiting ${where}:\n${out.bookings.map((b) => `• ${b.title}${b.start_date ? ` (${b.start_date}${b.start_time ? ` ${b.start_time}` : ""})` : ""}`).join("\n")}\n\n${owner === sender ? `Review and add them: ${reviewUrl}` : "The trip owner will review and add them."}`,
  );
}

export async function handleEmail(message: ForwardableEmailMessage, env: Env) {
  const sender = message.from.trim().toLowerCase();
  const allowed = (env.ALLOWED_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase());
  // trips+<trip id>@… (from the trip's Forward dialog) pins the email to that trip, no guessing
  const tag = message.to.toLowerCase().match(/^[^+@]+\+([a-z0-9_-]+)@/)?.[1];

  // Account mail for the sending address itself (e.g. Google verifying trips@ so it can have a
  // profile photo in Gmail) goes to the owner's inbox instead of being read as a booking
  // (Google's envelope sender is a bounce address like …@gaia.bounces.google.com, so match any google.com subdomain)
  if (/@([a-z0-9-]+\.)*google\.com$/.test(sender) && allowed[0]) {
    await message.forward(allowed[0]);
    return;
  }

  const owner = await authorize(message, env, sender, allowed, tag);
  if (owner == null) return;

  const mail = await readMail(message);
  if (!env.ANTHROPIC_API_KEY) {
    await reply(env, sender, `Couldn't read: ${mail.subject}`, "Email import isn't set up yet: the Worker has no ANTHROPIC_API_KEY secret.");
    return;
  }

  const trips = await tripsFor(env, owner, sender, tag);
  const pinned = tag ? trips.find((t) => t.id.toLowerCase() === tag) : undefined;
  const out = await extractBookings(env, sender, mail, trips, pinned);
  if (!out) return;
  out.bookings = evenGroupCosts(splitPassengers(out.bookings, await tripPeople(env, out.trip_id)));

  if (!out.bookings.length) {
    await reply(env, sender, `No booking found: ${mail.subject}`, "I couldn't find a flight, hotel, train or reservation in that email, so nothing was added.");
    return;
  }

  const mailId = await saveMail(env, owner, sender, mail.subject, mail);
  await saveBookings(env, owner, sender, mail.subject, out, mailId);
  // Open copies of the trip refetch their inbox now instead of on the next reload
  if (out.trip_id) await env.TRIP_ROOM.get(env.TRIP_ROOM.idFromName(out.trip_id)).signal("inbox").catch(() => undefined);
  await sendReceipt(env, sender, owner, trips, out);
}

/** The trip's people ("Manish Jain", "Nishi"…), to tell "Manish, Nishi" (two people) from "Jain, Manish" (one). */
async function tripPeople(env: Env, tripId: string | null): Promise<string[]> {
  if (!tripId) return [];
  try {
    const snap = await env.TRIP_ROOM.get(env.TRIP_ROOM.idFromName(tripId)).read();
    return (snap.meta.travelers ?? []).map((t: string) => t.toLowerCase());
  } catch {
    return [];
  }
}

/** D1 rows top out at 2 MB, counted in bytes (CJK text is 3 bytes a character): cut on a character boundary. */
function capBytes(s: string | undefined, max: number): string | null {
  if (!s) return null;
  const bytes = new TextEncoder().encode(s);
  return bytes.byteLength <= max ? s : new TextDecoder().decode(bytes.slice(0, max)).replace(/\uFFFD+$/, "");
}

/**
 * Runs extraction again on a kept email whose bookings were deleted, and saves the bookings as pending
 * inbox rows linked to the same mail. The caller has checked the mail and trip access. Returns how many
 * bookings were saved. No receipt is sent.
 */
export async function reimportMail(env: Env, owner: string, mailId: string, tripId: string | null): Promise<number> {
  const row = await env.DB.prepare("SELECT id, subject, sender, html, text, archived FROM mail WHERE id = ? AND owner = ?")
    .bind(mailId, owner)
    .first<{ id: string; subject: string | null; sender: string | null; html: string | null; text: string | null; archived: number }>();
  if (!row) throw new Error("Mail not found");
  if (!env.ANTHROPIC_API_KEY) throw new Error("Email import isn't set up yet: the Worker has no ANTHROPIC_API_KEY secret.");

  // Archived mail was moved to R2 by the daily archive (worker/archive.ts)
  let content: { html: string | null; text: string | null } = { html: row.html, text: row.text };
  if (row.archived) {
    const obj = await env.ARCHIVE.get(`mail/${row.id}.json`);
    if (!obj) throw new Error("The original email is no longer kept.");
    content = (await obj.json()) as typeof content;
  }
  const subject = row.subject ?? "";
  const body = (content.text?.trim() || htmlToText(content.html ?? "")).trim();
  const sender = row.sender ?? owner;

  // Same trip choice as handleEmail: the pinned trip, or the owner's trips to match against
  const pinned = tripId ? await env.DB.prepare("SELECT id, COALESCE(title, '') AS title, destination, start_date, end_date FROM trips WHERE id = ?").bind(tripId).first<TripRow>() : null;
  const trips = pinned ? [pinned] : await tripsFor(env, owner, sender, undefined);

  const out = await extract(env, subject, body, trips);
  if (pinned) out.trip_id = pinned.id;
  out.bookings = evenGroupCosts(splitPassengers(out.bookings, await tripPeople(env, out.trip_id)));
  if (!out.bookings.length) return 0;

  await saveBookings(env, owner, sender, subject, out, row.id);
  if (out.trip_id) await env.TRIP_ROOM.get(env.TRIP_ROOM.idFromName(out.trip_id)).signal("inbox").catch(() => undefined);
  return out.bookings.length;
}
