import { api } from "./api";
import { formatMoney } from "./fx";
import { locateBooking } from "./locate";
import { parseISODate } from "./dates";
import { dtf } from "./intl";
import { matchTraveler, travelerKey, type Item, type Reservation, type ReservationType } from "./trips";

export interface Booking {
  type: "flight" | "hotel" | "train" | "bus" | "car" | "restaurant" | "activity" | "other";
  title: string;
  confirmation?: string;
  start_date?: string;
  start_time?: string;
  end_date?: string;
  end_time?: string;
  location_name?: string;
  address?: string;
  from?: string;
  to?: string;
  notes?: string;
  traveler?: string;
  /** Total price, when the email or an attached PDF shows one. */
  cost?: number;
  currency?: string;
  /** Set when someone other than the owner forwarded it (from the trip's sender list). */
  forwarded_by?: string;
  /** update / cancel: the email changes or cancels a booking already on the trip. */
  change?: "new" | "update" | "cancel";
}

export interface InboxItem {
  id: string;
  trip_id: string | null;
  subject: string;
  booking: Booking;
  created_at: number;
  status?: "pending" | "added" | "dismissed";
}

/** Who besides the owner may forward emails to this trip's address. */
export const fetchSenders = (tripId: string) => api<{ emails: string[] }>(`/trips/${tripId}/senders`).then((r) => r.emails);
export const saveSenders = (tripId: string, emails: string[]) =>
  api<{ emails: string[] }>(`/trips/${tripId}/senders`, { method: "PUT", body: JSON.stringify({ emails }) }).then((r) => r.emails);

export const deleteInbox = (id: string) => api(`/inbox/${id}`, { method: "DELETE" });

/** Every forwarded booking, newest first, whatever happened to it. */
export const fetchInboxHistory = () => api<{ items: InboxItem[] }>("/inbox?all=1").then((r) => r.items);

export const fetchInbox = () => api<{ items: InboxItem[] }>("/inbox").then((r) => r.items);

/** An original email whose bookings were deleted, so it can be imported again. */
export interface DeletedMail {
  id: string;
  subject: string | null;
  sender: string | null;
  received_at: number;
}

/** Kept emails from the last 90 days with nothing left in the trip's inbox, newest first. */
export const fetchDeletedMail = (tripId?: string) =>
  api<{ items: DeletedMail[] }>(`/inbox/deleted${tripId ? `?trip=${encodeURIComponent(tripId)}` : ""}`).then((r) => r.items);

/** Runs the import again on a kept email; resolves to how many bookings were saved for review. */
export const reimportMail = (mailId: string, tripId?: string) =>
  api<{ saved: number }>(`/inbox/reimport/${mailId}`, { method: "POST", body: JSON.stringify({ trip_id: tripId ?? null }) }).then((r) => r.saved);

export const patchInbox = (id: string, body: { status?: "added" | "dismissed"; trip_id?: string | null }) =>
  api(`/inbox/${id}`, { method: "PATCH", body: JSON.stringify(body) });

/** Types that get a place on the map (venues), as opposed to flights and trains. */
export const PINNABLE = new Set<Booking["type"]>(["hotel", "restaurant", "activity", "car", "other"]);

/** Turn a booking into a trip item. Venues get geocoded so they show on the map. */
export async function bookingToItem(b: Booking, near?: [number, number]): Promise<Omit<Item, "id" | "section" | "order" | "createdAt">> {
  const lines = [
    b.confirmation && `Confirmation: ${b.confirmation}`,
    b.from && b.to && `${b.from} → ${b.to}`,
    b.end_date && b.end_date !== b.start_date && `${b.type === "hotel" ? "Check-out" : "Until"} ${b.end_date}${b.end_time ? ` ${b.end_time}` : ""}`,
    b.notes,
  ].filter(Boolean);

  let geo: { lat?: number; lng?: number; address?: string; osmId?: string; googlePlaceId?: string } = {};
  if (PINNABLE.has(b.type) && (b.address || b.location_name)) {
    try {
      const hit = await locateBooking(b.location_name ?? b.title, b.address, near);
      if (hit) geo = hit;
    } catch {
      /* offline: add without a pin */
    }
  }
  return {
    kind: "place",
    name: b.title,
    category: b.type,
    startTime: b.start_time,
    endTime: b.end_date && b.end_date !== b.start_date ? undefined : b.end_time,
    notes: lines.join("\n") || undefined,
    address: geo.address ?? b.address,
    lat: geo.lat,
    lng: geo.lng,
    osmId: geo.osmId,
    googlePlaceId: geo.googlePlaceId,
    located: true,
    cost: b.cost ?? undefined,
    costCurrency: b.cost != null ? b.currency?.toUpperCase() : undefined,
  };
}

const RES_TYPE: Partial<Record<Booking["type"], ReservationType>> = {
  flight: "flight",
  hotel: "lodging",
  train: "train",
  bus: "train",
  car: "car",
  restaurant: "restaurant",
  // Tickets and timed entries (museums, shows, tours) are bookings too: Reservations → Other
  activity: "other",
  other: "other",
};

/** Every booking becomes a reservation (activities and tickets as "Other"). */
export const reservationTypeFor = (b: Booking) => RES_TYPE[b.type];

/* ---- Changed and cancelled bookings: an email about a booking already on the trip updates that one ---- */

const normConf = (s?: string) => s?.toUpperCase().replace(/[\s-]/g, "") || undefined;
const normText = (s?: string) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const normTime = (t?: string) => (t ? t.padStart(5, "0") : undefined);

/** "AC1", "WS2318" from a flight title; a train's first number ("Nozomi 21") for trains. */
function numberOf(title: string, train: boolean) {
  const m = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?\d{1,4}\b/.exec(title);
  if (m) return m[0].replace(/\s/g, "");
  return train ? /\b\d{1,5}\b/.exec(title)?.[0] : undefined;
}

/** "Toronto (YYZ)" → "YYZ"; otherwise the first word, "Tokyo Haneda" → "TOKYO". */
function placeCode(s?: string) {
  const t = (s ?? "").trim();
  if (!t) return undefined;
  const iata = /\(([A-Za-z]{3})\)/.exec(t);
  return iata ? iata[1].toUpperCase() : t.split(/[\s,(]+/)[0].toUpperCase();
}

/**
 * Two passengers' bookings under one confirmation stay apart. Both names are resolved to the
 * trip's people first ("ADITYA JAIN" → "Me"); a name that isn't one of them filters nothing.
 */
function sameTraveler(b: Booking, r: Reservation, travelers: string[], aliases: Record<string, string>) {
  const tripPerson = (raw?: string) => {
    const m = matchTraveler(raw, travelers, aliases);
    return m && travelers.includes(m) ? m : undefined;
  };
  const want = tripPerson(b.traveler);
  if (!want || !r.traveler) return true;
  return (tripPerson(r.traveler) ?? r.traveler) === want;
}

const sameRoute = (r: Reservation, b: { from?: string; to?: string }) => {
  const from = placeCode(r.from);
  const to = placeCode(r.to);
  return !!from && !!to && from === placeCode(b.from) && to === placeCode(b.to);
};

/** Same nights (or the same day, for a one-night stay with no check-out). */
function overlaps(aStart?: string, aEnd?: string, bStart?: string, bEnd?: string) {
  if (!aStart || !bStart) return false;
  return aStart <= (bEnd ?? bStart) && bStart <= (aEnd ?? aStart);
}

/** No confirmation on one side: same flight or train number and day, lodging by name over the same nights, anything else by name and day. */
function looseMatch(b: Booking, title: string, type: ReservationType, r: Reservation) {
  if (type === "flight" || type === "train") {
    const n = numberOf(title, type === "train");
    return !!n && n === numberOf(r.title, type === "train") && !!r.startDate && r.startDate === b.start_date;
  }
  if (normText(r.title) !== normText(title)) return false;
  return type === "lodging" ? overlaps(b.start_date, b.end_date, r.startDate, r.endDate) : !!r.startDate && r.startDate === b.start_date;
}

/**
 * The trip booking an imported one is about (same confirmation, same flight/route, same day), if any.
 * Multi-leg flights and return trips share one confirmation, so with several under it the route or day picks the leg.
 */
export function matchExisting(b: Booking, reservations: Reservation[], travelers: string[] = [], aliases: Record<string, string> = {}): Reservation | undefined {
  const type = reservationTypeFor(b);
  if (!type) return undefined;
  const candidates = reservations.filter((r) => r.type === type && sameTraveler(b, r, travelers, aliases));
  const conf = normConf(b.confirmation);
  const shared = conf ? candidates.filter((r) => normConf(r.confirmation) === conf) : [];
  const hit = shared.length === 1 ? shared[0] : shared.find((r) => sameRoute(r, b)) ?? shared.find((r) => !!r.startDate && r.startDate === b.start_date);
  if (hit) return hit;
  const title = cleanTitle(b.title, b.confirmation).title;
  const strict = candidates.find((r) => (!conf || !normConf(r.confirmation)) && looseMatch(b, title, type, r));
  if (strict || (b.change !== "update" && b.change !== "cancel")) return strict;
  return changedMatch(b, title, type, candidates, shared);
}

const DAY_MS = 86_400_000;
/** Days between two ISO dates (Infinity when either is missing). */
const dayGap = (a?: string, b?: string) => (a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS : Infinity);
/** The booking whose start is nearest the date. */
const nearestTo = (list: Reservation[], date?: string) => list.reduce((best, r) => (dayGap(r.startDate, date) < dayGap(best.startDate, date) ? r : best));

/**
 * Looser rules for an email that changes or cancels a booking, when the strict ones found nothing:
 * the same flight or train number within three days, else the same confirmation (same route, or the nearest day).
 * Candidates are already of the same type and traveller.
 */
function changedMatch(b: Booking, title: string, type: ReservationType, candidates: Reservation[], shared: Reservation[]): Reservation | undefined {
  if (type === "flight" || type === "train") {
    const train = type === "train";
    const n = numberOf(title, train);
    const near = n ? candidates.filter((r) => numberOf(r.title, train) === n && dayGap(r.startDate, b.start_date) <= 3) : [];
    if (near.length) return nearestTo(near, b.start_date);
  }
  if (shared.length) return shared.find((r) => sameRoute(r, b)) ?? nearestTo(shared, b.start_date);
  return undefined;
}

/**
 * The older booking a newer one duplicates (a forwarded change imported as a new booking): same type
 * and traveller, and either the same confirmation with the same route or the same flight/train number
 * within three days. Null when the user kept both.
 */
export function duplicateOf(r: Reservation, all: Reservation[]): Reservation | undefined {
  const type = r.type;
  const conf = normConf(r.confirmation);
  const train = type === "train";
  const number = type === "flight" || type === "train" ? numberOf(r.title, train) : undefined;
  return all.find(
    (o) =>
      o.id !== r.id &&
      o.id !== r.notDuplicateOf &&
      o.type === type &&
      o.createdAt < r.createdAt &&
      (!o.traveler || !r.traveler || travelerKey(o.traveler) === travelerKey(r.traveler)) &&
      ((!!conf && normConf(o.confirmation) === conf && sameRoute(o, r)) || (!!number && numberOf(o.title, train) === number && dayGap(o.startDate, r.startDate) <= 3)),
  );
}

export interface BookingChange {
  field: string;
  label: string;
  from: string;
  to: string;
}

const LABELS: Record<ReservationType, { start: string; end: string; from: string; to: string }> = {
  flight: { start: "Departs", end: "Arrives", from: "From", to: "To" },
  train: { start: "Departs", end: "Arrives", from: "From", to: "To" },
  lodging: { start: "Check-in", end: "Check-out", from: "From", to: "To" },
  car: { start: "Pick-up", end: "Drop-off", from: "Pick-up location", to: "Drop-off location" },
  restaurant: { start: "Starts", end: "Ends", from: "From", to: "To" },
  other: { start: "Starts", end: "Ends", from: "From", to: "To" },
};

const clock = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return Number.isNaN(h) ? t : dtf(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(Date.UTC(2000, 0, 1, h, m || 0));
};
const when = (date?: string, time?: string) =>
  [date && dtf(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(parseISODate(date)), time && clock(time)]
    .filter(Boolean)
    .join(" ") || "—";
const money = (amount?: number, currency?: string) => (amount != null ? formatMoney(amount, currency ?? "CAD") : "—");

/**
 * What the email changes on the trip's booking, as rows for the card. An email field left out
 * keeps the booking's value; only fields that really differ are listed.
 */
function diffs(r: Reservation, next: Partial<Reservation>) {
  const given = Object.fromEntries(Object.entries(next).filter(([, v]) => v != null && v !== ""));
  const e = { ...r, ...given } as Reservation;
  const L = LABELS[r.type];
  const rows: BookingChange[] = [];
  const patch: Partial<Reservation> = {};
  const add = (row: BookingChange, fields: Partial<Reservation>) => {
    rows.push(row);
    Object.assign(patch, fields);
  };

  if (normText(e.title) !== normText(r.title)) add({ field: "title", label: "Name", from: r.title, to: e.title }, { title: e.title });
  const dateChanged = e.startDate !== r.startDate;
  const timeChanged = normTime(e.startTime) !== normTime(r.startTime);
  if (dateChanged || timeChanged)
    add({ field: "start", label: L.start, from: when(r.startDate, r.startTime), to: when(e.startDate, e.startTime) }, {
      ...(dateChanged ? { startDate: e.startDate } : {}),
      ...(timeChanged ? { startTime: e.startTime } : {}),
    });
  const endDateChanged = e.endDate !== r.endDate;
  const endTimeChanged = normTime(e.endTime) !== normTime(r.endTime);
  if (endDateChanged || endTimeChanged)
    add({ field: "end", label: L.end, from: when(r.endDate, r.endTime), to: when(e.endDate, e.endTime) }, {
      ...(endDateChanged ? { endDate: e.endDate } : {}),
      ...(endTimeChanged ? { endTime: e.endTime } : {}),
    });
  if (normText(e.from) !== normText(r.from)) add({ field: "from", label: L.from, from: r.from ?? "", to: e.from ?? "" }, { from: e.from });
  if (normText(e.to) !== normText(r.to)) add({ field: "to", label: L.to, from: r.to ?? "", to: e.to ?? "" }, { to: e.to });
  if (normText(e.address) !== normText(r.address))
    add({ field: "address", label: "Address", from: r.address ?? "", to: e.address ?? "" }, { address: e.address, ...(next.lat != null ? { lat: next.lat, lng: next.lng } : {}) });
  if (normConf(e.confirmation) !== normConf(r.confirmation)) add({ field: "confirmation", label: "Confirmation", from: r.confirmation ?? "", to: e.confirmation ?? "" }, { confirmation: e.confirmation });
  if (e.cost !== r.cost || (e.cost != null && e.costCurrency !== r.costCurrency))
    add({ field: "cost", label: "Cost", from: money(r.cost, r.costCurrency), to: money(e.cost, e.costCurrency) }, { cost: e.cost, costCurrency: e.costCurrency });
  // Notes are long: say they changed, without a diff
  if (normText(e.notes) !== normText(r.notes)) add({ field: "notes", label: "Details", from: "", to: "Changed" }, { notes: e.notes });
  return { rows, patch };
}

/** The changed fields, as "Departs  Tue, Dec 1 10:18 AM → Tue, Dec 1 11:05 AM" rows. Empty when nothing differs. */
export function changesBetween(r: Reservation, next: Partial<Reservation>): BookingChange[] {
  return diffs(r, next).rows;
}

/** Only the changed fields of the trip's booking, with the new values from the email (for an update in place). */
export function updatePatch(r: Reservation, next: Partial<Reservation>): Partial<Reservation> {
  return diffs(r, next).patch;
}

/**
 * "Nintendo Museum timed ticket (Purchase M0715366501)" → title "Nintendo Museum timed ticket",
 * confirmation "M0715366501": order numbers belong in Confirmation #, not the name.
 */
export function cleanTitle(title: string, confirmation?: string) {
  const m = /\s*[(\[]\s*(?:purchase|order|booking|reservation|confirmation|ref(?:erence)?)\b[^)\]]*?([A-Z0-9][A-Z0-9-]{4,})?\s*[)\]]/i.exec(title);
  if (!m) return { title, confirmation };
  return { title: title.replace(m[0], "").trim() || title, confirmation: confirmation || m[1] };
}

export async function bookingToReservation(b: Booking, near?: [number, number]): Promise<Omit<Reservation, "id" | "createdAt">> {
  const type = RES_TYPE[b.type] ?? "other";
  let geo: { lat?: number; lng?: number; address?: string } = {};
  if ((type === "lodging" || type === "restaurant" || type === "other") && (b.address || b.location_name)) {
    try {
      const hit = await locateBooking(b.location_name, b.address, near);
      if (hit) geo = { lat: hit.lat, lng: hit.lng, address: hit.address };
    } catch {
      /* offline */
    }
  }
  return {
    type,
    ...cleanTitle(b.title, b.confirmation),
    startDate: b.start_date,
    startTime: b.start_time,
    endDate: b.end_date,
    endTime: b.end_time,
    from: b.from ?? (type === "car" ? b.location_name : undefined),
    to: b.to,
    address: geo.address ?? b.address,
    lat: geo.lat,
    lng: geo.lng,
    notes: b.notes,
    traveler: b.traveler,
    cost: b.cost ?? undefined,
    costCurrency: b.cost != null ? b.currency?.toUpperCase() : undefined,
  };
}
