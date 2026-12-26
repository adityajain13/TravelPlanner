import { travelInstant } from "./airports";
import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import { generateKeyBetween } from "fractional-indexing";
import { nanoid } from "nanoid";
import { db, INDEX_VERSION } from "./db";
import { daysBetween } from "./dates";
import { applyRevert, watchHistory, type HistoryEntry } from "./history";
import { storeSnapshot, takeSnapshot, type SnapshotKind, type TripSnapshot } from "./snapshots";
import type { TripStatus } from "./tripStatus";

/*
 * Trip doc layout (one Y.Doc per trip, persisted offline in IndexedDB as `trip-<id>`):
 *
 *   meta:  Y.Map  { title, destination, startDate, endDate, center? [lng, lat] }
 *   lists: Y.Map  listId -> Y.Map { title, order }        e.g. "Places to visit"
 *   items: Y.Map  itemId -> Y.Map { ...Item fields }
 *   drafts: Y.Map draftId -> Y.Map { date, name, createdAt }   alternative plans for a day; their
 *          stops are ordinary items in section "draft:<draftId>"
 *   history: Array of HistoryEntry  every change, labelled by origin, revertable (see ./history)
 *
 * Items are a flat map with a `section` ("day:YYYY-MM-DD" | "list:<id>") and a fractional
 * `order` key, instead of nested arrays. Two people moving items at once can't corrupt the
 * order, and a field edit on one item never conflicts with a move of another.
 *
 * Every write goes through `edit()` with an origin, so later phases can label history
 * ("you", "Rahul", "Claude") and offer per-origin undo.
 */

export type ItemKind = "place" | "note" | "checklist";
export interface CheckItem {
  id: string;
  text: string;
  done?: boolean;
}

export interface Item extends CostSplit {
  id: string;
  kind: ItemKind;
  section: string;
  order: string;
  name: string;
  notes?: string;
  startTime?: string; // "HH:MM"
  endTime?: string;
  afterRes?: string; // the stop waits for this booking (reservation id): it sits after it in the plan and starts once it ends
  /** How long you'll be here, in minutes (Settings → Stop times: Auto works times out from it). */
  stay?: number;
  /** Only a point to route through (a viewpoint on the drive, a pass): no time, no number. */
  waypoint?: boolean;
  lat?: number;
  lng?: number;
  address?: string;
  category?: string;
  osmId?: string; // e.g. "N123456" — stable OSM reference, fine to store forever
  googlePlaceId?: string;
  /** Last Google details seen for this place (rating, hours, phone…), kept for offline use. */
  google?: import("./google").GoogleDetails & { fetchedAt: number };
  /** Entry fee, meal, tickets… counted in the budget. Currency defaults to the trip's. */
  cost?: number;
  costCurrency?: string;
  /** Photo shown on the card and the pin popup (URL + credit only). */
  image?: import("./images").PlaceImage;
  /** Only these trip people go here (e.g. each person's own home on the day you fly); none = everyone. */
  who?: string[];
  /** A place only some go to, driven there (and back) by one person who isn't in `who`. */
  ride?: { by: string; drop?: boolean; pick?: boolean };
  /** Virtual stops only (branches.withRides, never stored): the place a drop-off or pick-up is for, and which. */
  rideOf?: string;
  rideKind?: "drop" | "pick";
  /** Virtual stops only: the people being driven (the place's `who`). */
  rideWith?: string[];
  /** Virtual pick-ups only, from auto times: minutes the driver waits, or minutes the riders wait. */
  rideWait?: number;
  rideLate?: number;
  /** How you get here from the previous stop of the day; falls back to the trip default. */
  travelMode?: import("./routing").TravelMode;
  /** Extra minutes added to the way here (traffic, parking…). */
  travelBuffer?: number;
  /** A rest stop at this hotel booking (its id): back to the room mid-day. */
  restAt?: string;
  /** The forwarded email (inbox row) this came from. */
  inboxId?: string;
  /** Imported stop whose pin came from the careful booking lookup (older imports get re-checked once). */
  located?: boolean;
  /** Checklist rows (kind "checklist"); the item's name is the checklist title. */
  checks?: CheckItem[];
  createdAt: number;
}

export interface TripMeta {
  title: string;
  destination: string;
  startDate: string;
  endDate: string;
  center?: [number, number];
  /** ISO country of the destination (lowercase); keeps place lookups in-country. */
  countryCode?: string;
  /** Cover photo for the trip header. */
  cover?: import("./images").PlaceImage;
  /** The cover photo's dominant hue (0–360), worked out from the photo; `url` is the cover it was read from. */
  coverHue?: { url: string; h: number };
  /** Default way of getting between stops (Wanderlog defaults to driving). */
  travelMode?: import("./routing").TravelMode;
  /** Budget: everything is totalled in this currency (ISO code, e.g. "CAD"). */
  currency?: string;
  /** Prepaid travel cards (Suica, PASMO…) loaded with money and paid with. Read them with walletsOf. */
  wallets?: StoredWallet[];
  budget?: number;
  /** Settle-up: true (default when unset) = fewest payments, money may pass through someone; false = each pair settles directly. */
  simplifyDebts?: boolean;
  /** People splitting costs; the first is "you". */
  travelers?: string[];
  /** Names as bookings print them → the trip person they are ("aditya jain" → "Me"). */
  travelerAliases?: Record<string, string>;
  /** Custom subheading per day/list (e.g. "Osaka" under a day), keyed by section key. */
  subtitles?: Record<string, string>;
  /** Day colours picked by hand, by ISO date. Others use defaultDayColor. */
  dayColors?: Record<string, string>;
  /** Travel mode for the leg back to the hotel, per day section. */
  hotelLegModes?: Record<string, import("./routing").TravelMode>;
  /** Extra minutes on hotel / airport / booking legs, keyed like hotelLegModes. */
  legBuffers?: Record<string, number>;
  /** When each day starts (auto stop times), by ISO date. */
  dayStarts?: Record<string, string>;
  /** Name of the plan each day uses now (days with drafts), by ISO date; default "Original". */
  planNames?: Record<string, string>;
  /** Sections collapsed in the itinerary, for everyone on the trip (section keys). */
  collapsed?: string[];
  /** Planning, booked or done. Unset: done once the end date has passed (see statusOf). */
  status?: TripStatus;
}

/** A prepaid stored-value card: loaded with top-ups, then paid with (see budget.walletSummary). */
export interface Wallet {
  /** Stable id; expenses point at it through `wallet`. Names don't have to be unique (name + owner do). */
  id: string;
  name: string;
  /** The traveller whose card it is (their money; the payer of anything paid with it). */
  owner: string;
  /** Currency the card holds, e.g. "JPY". */
  currency: string;
}

/** A card as saved. Cards saved before ids existed have none (walletsOf gives them one). */
export type StoredWallet = Omit<Wallet, "id"> & { id?: string };

export type ReservationType = "flight" | "lodging" | "car" | "train" | "restaurant" | "other";

/** Wanderlog-style booking: lives in its own tab and shows as chips on the matching days. */
export interface TravelEnd {
  q: string;
  lat: number;
  lng: number;
  tz?: string;
}

export interface Reservation extends CostSplit {
  id: string;
  type: ReservationType;
  title: string; // "AC1 Toronto → Tokyo", "Hotel Granvia Kyoto"
  confirmation?: string;
  startDate?: string; // depart / check-in / pickup / reservation date
  startTime?: string;
  endDate?: string; // arrive / check-out / drop-off
  endTime?: string;
  from?: string; // flights, trains, car pickup location
  to?: string; // destination, car drop-off location
  /** Where from/to are (looked up in the background for trains, buses and cars) with their time
   *  zone, so long-distance rides sort by real time. `q` is the text it was looked up from. */
  fromAt?: TravelEnd;
  toAt?: TravelEnd;
  address?: string;
  lat?: number;
  lng?: number;
  notes?: string;
  cost?: number;
  costCurrency?: string;
  /** Who it's for (passenger / guest), when each traveller has their own booking. */
  traveler?: string;
  /** The forwarded email (inbox row) this came from, so deleting the email can remove it. */
  inboxId?: string;
  /** Set when an email updated this booking: when, and what changed (shown as "Updated" until "Got it"). */
  changedAt?: number;
  lastChanges?: { label: string; from: string; to: string }[];
  /** Set on a booking the user kept beside the older one it looked like a duplicate of. */
  notDuplicateOf?: string;
  /** Imported notes put into the standard layout (1 = done; never retried). */
  notesTidy?: number;
  /** Live flight status (filled in on travel days when a flight-status key is set). Local times "YYYY-MM-DDTHH:MM". */
  live?: { status?: string; depTerminal?: string; depGate?: string; arrTerminal?: string; arrGate?: string; belt?: string; depAt?: string; arrAt?: string; checkedAt: number };
  createdAt: number;
}

/** By date and time (flights by real departure instant); the same flight/booking stays together, one row per traveller (A–Z). */
export function sortReservations(list: Reservation[]): Reservation[] {
  const k = (r: Reservation) => `${r.startDate ?? "9999-99-99"} ${r.startTime ?? "99:99"}`;
  // Flights compare by when they really leave (each airport's time zone), once airports are loaded
  const when = new Map(list.map((r) => [r, travelInstant(r, "dep")]));
  return [...list].sort(
    (a, b) =>
      (when.get(a) != null && when.get(b) != null ? when.get(a)! - when.get(b)! : k(a).localeCompare(k(b))) ||
      a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) ||
      (a.traveler ?? "").localeCompare(b.traveler ?? "", undefined, { sensitivity: "base" }) ||
      a.createdAt - b.createdAt,
  );
}

export type ExpenseCategory =
  | "flights"
  | "lodging"
  | "car"
  | "transit"
  | "food"
  | "drinks"
  | "sightseeing"
  | "activities"
  | "shopping"
  | "gas"
  | "groceries"
  | "other"
  /** legacy, read as "transit" */
  | "transport";

/** Budget overrides for a cost that lives on a stop or a reservation. */
export interface CostSplit {
  costCategory?: ExpenseCategory;
  costPaidBy?: string;
  /** Traveler names sharing it; missing = everyone. */
  costSplit?: string[];
  /** Paid with this prepaid card (its id): counts at the card's rate, paid by its owner, and off its balance. */
  costWallet?: string;
}

export interface Expense {
  id: string;
  title: string;
  amount: number;
  currency: string;
  category: ExpenseCategory;
  date?: string;
  paidBy?: string;
  /** Traveler names sharing this cost; empty/missing = everyone. */
  splitWith?: string[];
  /** Uneven split: each person's part (in `currency`); overrides splitWith when present. */
  shares?: Record<string, number>;
  notes?: string;
  /** A scanned receipt (meals, convenience stores…): shown in Budget → Receipts. */
  kind?: "receipt" | "payment";
  /** kind "payment": one person paying another back. `paidBy` paid, `splitWith[0]` received. Not spending (see budget.paymentsOf). */
  receipt?: Receipt;
  /** The stop it was spent at. */
  itemId?: string;
  /** The booking this receipt is for (instead of a stop). */
  resId?: string;
  /** What the card was actually charged (e.g. 81.37 CAD for a ¥8,800 receipt). Counted in the budget instead of the exchange-rate estimate. */
  charged?: number;
  /** Currency of `charged`; defaults to the trip currency. */
  chargedCurrency?: string;
  /** "topup": money loaded onto a prepaid card (not spending). "adjust": balance correction for untracked taps. */
  walletKind?: "topup" | "adjust";
  /** The prepaid card this was paid with (or, for a top-up, loaded onto): its Wallet id. Older expenses hold the card's name (see walletFor). Missing = credit card / cash. */
  wallet?: string;
  createdAt: number;
}

export interface ReceiptItem {
  name: string;
  /** As printed, when it was translated ("おにぎり"). */
  original?: string;
  qty?: number;
  /** Line total as printed (negative for discounts). */
  price: number;
  /** Sales tax applies (receipts where tax is added on top, e.g. Canada/US). */
  taxable?: boolean;
  /** Who had it (by-item split); several = shared evenly. */
  who?: string[];
}

export interface Receipt {
  merchant: string;
  items: ReceiptItem[];
  subtotal?: number;
  /** Tax added on top of the item prices (0/absent when prices include it, like Japan or the EU). */
  tax?: number;
  tip?: number;
  /** Prices already include tax. */
  taxIncluded?: boolean;
  /** How it's charged: the payer, evenly among splitWith, or by item. */
  split?: "payer" | "even" | "items";
  /** The scanned photo (receipt photo id on the server), when it was kept. */
  photoId?: string;
}

export interface ListMeta {
  id: string;
  title: string;
  order: string;
}

/** An alternative plan for one day ("forked" from the day or another draft). */
export interface DayDraft {
  id: string;
  date: string;
  name: string;
  createdAt: number;
  /** "HH:MM"; unset = the day's own start (meta.dayStarts). */
  dayStart?: string;
}

export interface TripState {
  meta: TripMeta;
  lists: ListMeta[];
  drafts: DayDraft[];
  items: Item[];
  reservations: Reservation[];
  expenses: Expense[];
}

/** "auto": background lookups. Not logged in history and not undoable. */
export type EditOrigin = { by: "me" | "remote" | "claude" | "email" | "auto"; label?: string };
export const ME: EditOrigin = { by: "me" };
export const AUTO: EditOrigin = { by: "auto" };
export const REVERT: EditOrigin = { by: "me", label: "Revert" };

export const daySection = (date: string) => `day:${date}`;
export const listSection = (id: string) => `list:${id}`;
export const draftSection = (id: string) => `draft:${id}`;
export const isDraftSection = (section: string) => section.startsWith("draft:");

interface OpenTrip {
  doc: Y.Doc;
  persistence: IndexeddbPersistence;
  ready: Promise<void>;
}

const open = new Map<string, OpenTrip>();

export function openTrip(id: string): OpenTrip {
  let t = open.get(id);
  if (!t) {
    const doc = new Y.Doc();
    // Before IndexedDB loads on purpose: the load transaction fills the history cache
    watchHistory(doc);
    const persistence = new IndexeddbPersistence(`trip-${id}`, doc);
    const ready = persistence.whenSynced.then(() => undefined);
    t = { doc, persistence, ready };
    open.set(id, t);
    // Keep the home-screen index in sync with the doc's metadata
    doc.getMap("meta").observe(() => syncIndex(id, doc));
  }
  return t;
}

function syncIndex(id: string, doc: Y.Doc) {
  const m = doc.getMap("meta").toJSON() as Partial<TripMeta>;
  if (!m.title) return;
  const fields = {
    ...indexExtras(m),
    title: m.title,
    destination: m.destination ?? "",
    startDate: m.startDate ?? "",
    endDate: m.endDate ?? "",
    status: m.status,
    updatedAt: Date.now(),
  };
  // update() keeps shareToken/role on shared trips; put() only for trips not indexed yet
  void db.trips.update(id, fields).then(async (n) => {
    if (n === 0) await db.trips.put({ id, ...fields });
  });
}

/** Fields the trips page shows that come from the trip doc (besides title, dates and status). */
function indexExtras(m: Partial<TripMeta>) {
  return {
    cover: m.cover?.thumb ?? m.cover?.url ?? null,
    countryCode: m.countryCode,
    me: m.travelers?.[0],
    hue: m.coverHue && m.cover && m.coverHue.url === m.cover.url ? m.coverHue.h : undefined,
    ix: INDEX_VERSION,
  };
}

/**
 * Trip list: fill in index fields for trips indexed before those fields existed (touches nothing else, not updatedAt).
 * False when this device only knows the trip from the server's list: its contents haven't been downloaded, so there is
 * nothing to read yet (see fillIndex in sync.ts).
 */
export async function backfillIndex(id: string): Promise<boolean> {
  const { doc, ready } = openTrip(id);
  await ready;
  const meta = doc.getMap("meta").toJSON() as Partial<TripMeta>;
  if (!meta.title) return false;
  await db.trips.update(id, indexExtras(meta));
  return true;
}

const readOnly = new WeakSet<Y.Doc>();
/** View-only share links: local edits are blocked (the server drops them too). */
export function setReadOnly(doc: Y.Doc, ro: boolean) {
  if (ro) readOnly.add(doc);
  else readOnly.delete(doc);
}

export function edit(doc: Y.Doc, fn: () => void, origin: EditOrigin = ME) {
  if (readOnly.has(doc)) return;
  doc.transact(fn, origin);
}

/** Put the records back to before these history entries; logged as a "Revert" and undoable. */
export function revertHistory(doc: Y.Doc, entries: HistoryEntry[]) {
  edit(doc, () => applyRevert(doc, entries), REVERT);
}

/** Takes a plan snapshot for the time-lapse (see ./snapshots). Not a plan edit, so no history entry; read-only trips refuse it. */
export function snapshotTrip(doc: Y.Doc, kind: SnapshotKind, manual: boolean): boolean {
  if (readOnly.has(doc)) return false;
  return takeSnapshot(doc, kind, manual);
}

/** Stores a snapshot built elsewhere (e.g. reconstructed from history); read-only trips refuse it. */
export function saveTripSnapshot(doc: Y.Doc, snap: TripSnapshot): boolean {
  if (readOnly.has(doc)) return false;
  return storeSnapshot(doc, snap);
}

export async function createTrip(meta: TripMeta): Promise<string> {
  const id = nanoid(12);
  const { doc, ready } = openTrip(id);
  await ready;
  edit(doc, () => {
    const m = doc.getMap("meta");
    for (const [k, v] of Object.entries(meta)) if (v !== undefined) m.set(k, v);
    const lists = doc.getMap<Y.Map<unknown>>("lists");
    const l = new Y.Map<unknown>();
    l.set("title", "Places to visit");
    l.set("order", generateKeyBetween(null, null));
    lists.set(nanoid(8), l);
  });
  return id;
}

/** Removes the trip from this device; owners also delete it on the server (best effort). */
export async function deleteTrip(id: string, opts: { server: boolean; leave?: string }) {
  if (opts.leave) {
    // Someone else's trip: leave it (removes you from its people) rather than deleting it
    const res = await fetch(`/travelplanner/api/trips/${id}/members/${encodeURIComponent(opts.leave)}`, { method: "DELETE", credentials: "same-origin" }).catch(() => null);
    if (!res?.ok) throw new Error("Couldn't leave the trip — try again online");
  } else if (opts.server) {
    const res = await fetch(`/travelplanner/api/trips/${id}`, { method: "DELETE", credentials: "same-origin" }).catch(() => null);
    if (res && !res.ok && res.status !== 401) throw new Error("Couldn't delete on the server");
  }
  const t = openTrip(id);
  await t.ready;
  await t.persistence.clearData();
  t.doc.destroy();
  open.delete(id);
  await db.trips.delete(id);
  await db.regions.delete(id);
  await db.dayMaps.where("tripId").equals(id).delete();
}

export function readTrip(doc: Y.Doc): TripState {
  const meta = doc.getMap("meta").toJSON() as TripMeta;
  const lists = [...doc.getMap<Y.Map<unknown>>("lists").entries()]
    .map(([id, m]) => ({ id, ...(m.toJSON() as Omit<ListMeta, "id">) }))
    .sort(byOrder);
  const items = [...doc.getMap<Y.Map<unknown>>("items").values()]
    .map((m) => m.toJSON() as Item)
    .sort(byOrder);
  const reservations = records<Reservation>(doc, "reservations").sort((a, b) =>
    `${a.startDate ?? "9999"}${a.startTime ?? ""}`.localeCompare(`${b.startDate ?? "9999"}${b.startTime ?? ""}`),
  );
  const expenses = records<Expense>(doc, "expenses").sort(
    (a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.createdAt - a.createdAt,
  );
  const drafts = records<DayDraft>(doc, "drafts").sort((a, b) => a.createdAt - b.createdAt);
  return { meta, lists, drafts, items, reservations, expenses };
}

const records = <T,>(doc: Y.Doc, name: string) =>
  [...doc.getMap<Y.Map<unknown>>(name).entries()].map(([id, m]) => ({ ...(m.toJSON() as object), id }) as T);

/* ---- Reservations & expenses: flat maps of records, same CRDT-friendly shape as items ---- */

function upsert(doc: Y.Doc, name: string, id: string, data: Record<string, unknown>, origin: EditOrigin) {
  edit(
    doc,
    () => {
      const map = doc.getMap<Y.Map<unknown>>(name);
      let m = map.get(id);
      if (!m) {
        m = new Y.Map<unknown>();
        map.set(id, m);
      }
      for (const [k, v] of Object.entries(data)) {
        if (k === "id") continue;
        if (v === undefined || v === "" || v === null || (typeof v === "number" && Number.isNaN(v))) m.delete(k);
        else m.set(k, v);
      }
    },
    origin,
  );
}

export function saveReservation(doc: Y.Doc, r: Omit<Reservation, "id" | "createdAt"> & { id?: string; createdAt?: number }, origin: EditOrigin = ME) {
  const id = r.id ?? nanoid(10);
  upsert(doc, "reservations", id, { ...r, createdAt: r.createdAt ?? Date.now() }, origin);
  return id;
}

export const removeReservation = (doc: Y.Doc, id: string, origin: EditOrigin = ME) =>
  edit(doc, () => doc.getMap("reservations").delete(id), origin);

/** Sets fields on one booking; undefined clears a field. Other fields stay as they are. */
export const patchReservation = (doc: Y.Doc, id: string, patch: Record<string, unknown>, origin: EditOrigin = ME) =>
  upsert(doc, "reservations", id, patch, origin);

/** A duplicate merged into the booking it duplicates: the kept one takes the patch, the other goes, in one change. */
export function mergeReservations(doc: Y.Doc, keepId: string, patch: object, dropId: string, origin: EditOrigin = ME) {
  edit(
    doc,
    () => {
      upsert(doc, "reservations", keepId, patch as Record<string, unknown>, origin);
      doc.getMap("reservations").delete(dropId);
    },
    origin,
  );
}

export function saveExpense(doc: Y.Doc, e: Omit<Expense, "id" | "createdAt"> & { id?: string; createdAt?: number }, origin: EditOrigin = ME) {
  const id = e.id ?? nanoid(10);
  upsert(doc, "expenses", id, { ...e, createdAt: e.createdAt ?? Date.now() }, origin);
  return id;
}

export const removeExpense = (doc: Y.Doc, id: string, origin: EditOrigin = ME) =>
  edit(doc, () => doc.getMap("expenses").delete(id), origin);

/* ---- Prepaid cards ---- */

/** Id a card had before ids existed: its name, prefixed so it can't clash with a nanoid. */
const legacyId = (name: string) => `w:${name}`;
const isLegacyId = (id: string) => id.startsWith("w:");

/** Every card on a trip, each with an id (a card saved before ids existed gets `w:${name}` until it is edited). */
export function walletsOf(meta: Pick<TripMeta, "wallets">): Wallet[] {
  return (meta.wallets ?? []).map((w) => ({ ...w, id: w.id || legacyId(w.name) }));
}

/**
 * The card an expense's `wallet` value points at: by id first, then by name (expenses saved before ids).
 * When two cards share that name, the one saved before ids wins, since a bare name could only have meant that one.
 */
export function walletFor(meta: Pick<TripMeta, "wallets">, ref?: string): Wallet | undefined {
  if (!ref) return undefined;
  const list = walletsOf(meta);
  const byId = list.find((w) => w.id === ref);
  if (byId) return byId;
  const named = list.filter((w) => w.name === ref);
  return named.find((w) => isLegacyId(w.id)) ?? named[0];
}

const storedWallets = (doc: Y.Doc): StoredWallet[] => (doc.getMap("meta").get("wallets") as StoredWallet[] | undefined) ?? [];

/** The expenses and top-ups that pay with this card (by id or legacy name). `meta` is the list as it is now. */
function expensesOn(doc: Y.Doc, meta: Pick<TripMeta, "wallets">, card: Wallet): Y.Map<unknown>[] {
  return [...doc.getMap<Y.Map<unknown>>("expenses").values()].filter((m) => {
    const ref = m.get("wallet");
    return typeof ref === "string" && walletFor(meta, ref)?.id === card.id;
  });
}

/** Adds a card with a new id. False when the name is empty or this owner already has a card by that name. */
export function addWallet(doc: Y.Doc, w: Omit<Wallet, "id">, origin: EditOrigin = ME): boolean {
  const name = w.name.trim();
  const stored = storedWallets(doc);
  if (!name || walletsOf({ wallets: stored }).some((x) => x.name === name && x.owner === w.owner)) return false;
  updateMeta(doc, { wallets: [...stored, { id: nanoid(8), name, owner: w.owner, currency: w.currency }] }, origin);
  return true;
}

/**
 * Edits a card's name, owner or currency. `ref` is its id (or its name, for a card saved before ids).
 * One change: the card is written with an id (a new one if it had none), every expense that paid with it
 * is pointed at that id, and when the owner changes, their paidBy follows. False when the card is missing,
 * the name is empty, or the owner already has a card by that name.
 */
export function updateWallet(doc: Y.Doc, ref: string, patch: Partial<Pick<Wallet, "name" | "owner" | "currency">>, origin: EditOrigin = ME): boolean {
  const stored = storedWallets(doc);
  const meta = { wallets: walletsOf({ wallets: stored }) };
  const target = walletFor(meta, ref);
  if (!target) return false;
  const name = (patch.name ?? target.name).trim();
  const owner = patch.owner ?? target.owner;
  if (!name || meta.wallets.some((w) => w.id !== target.id && w.name === name && w.owner === owner)) return false;
  const next: Wallet = { id: isLegacyId(target.id) ? nanoid(8) : target.id, name, owner, currency: patch.currency ?? target.currency };
  const at = meta.wallets.findIndex((w) => w.id === target.id);
  const pointing = expensesOn(doc, meta, target);
  edit(
    doc,
    () => {
      doc.getMap("meta").set(
        "wallets",
        stored.map((w, i) => (i === at ? next : w)),
      );
      for (const m of pointing) {
        if (m.get("wallet") !== next.id) m.set("wallet", next.id);
        if (owner !== target.owner) m.set("paidBy", owner);
        // "Suica Vishal top-up" → "Suica top-up": card-made titles follow a rename
        const title = m.get("title");
        if (next.name !== target.name && m.get("walletKind") && typeof title === "string" && title.startsWith(target.name)) m.set("title", next.name + title.slice(target.name.length));
      }
    },
    origin,
  );
  return true;
}

/** Removes a card (`ref`: its id or legacy name), but only when no expense or top-up uses it. False when something still does. */
export function removeWallet(doc: Y.Doc, ref: string, origin: EditOrigin = ME): boolean {
  const stored = storedWallets(doc);
  const meta = { wallets: walletsOf({ wallets: stored }) };
  const target = walletFor(meta, ref);
  if (!target || expensesOn(doc, meta, target).length) return false;
  const at = meta.wallets.findIndex((w) => w.id === target.id);
  updateMeta(doc, { wallets: stored.filter((_, i) => i !== at) }, origin);
  return true;
}

const byOrder = (a: { order: string }, b: { order: string }) =>
  a.order < b.order ? -1 : a.order > b.order ? 1 : 0;

/** Sections in display order: lists first (like Wanderlog), then each trip day. */
export function sectionsFor(state: TripState): string[] {
  return [
    ...state.lists.map((l) => listSection(l.id)),
    ...daysBetween(state.meta.startDate, state.meta.endDate).map(daySection),
  ];
}

function itemsIn(doc: Y.Doc, section: string, excludeId?: string): Item[] {
  return [...doc.getMap<Y.Map<unknown>>("items").values()]
    .map((m) => m.toJSON() as Item)
    .filter((i) => i.section === section && i.id !== excludeId)
    .sort(byOrder);
}

export function addItem(
  doc: Y.Doc,
  section: string,
  data: Omit<Item, "id" | "section" | "order" | "createdAt">,
  origin: EditOrigin = ME,
  /** Insert before the item currently at this position (default: append). */
  index?: number,
): string {
  const id = nanoid(10);
  const existing = itemsIn(doc, section);
  const i = index == null ? existing.length : Math.max(0, Math.min(index, existing.length));
  const order = generateKeyBetween(existing[i - 1]?.order ?? null, existing[i]?.order ?? null);
  edit(
    doc,
    () => {
      const m = new Y.Map<unknown>();
      const full: Item = { ...data, id, section, order, createdAt: Date.now() };
      for (const [k, v] of Object.entries(full)) if (v !== undefined) m.set(k, v);
      doc.getMap<Y.Map<unknown>>("items").set(id, m);
    },
    origin,
  );
  return id;
}

export function updateItem(doc: Y.Doc, id: string, patch: Partial<Omit<Item, "id">>, origin: EditOrigin = ME) {
  const m = doc.getMap<Y.Map<unknown>>("items").get(id);
  if (!m) return;
  edit(
    doc,
    () => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === "") m.delete(k);
        else m.set(k, v);
      }
    },
    origin,
  );
}

/** Two stops are the same place: same Google/OSM place, or the same name within ~150 m. */
export function samePlace(a: Item, b: Item) {
  if (a.kind !== "place" || b.kind !== "place") return false;
  if (a.googlePlaceId && a.googlePlaceId === b.googlePlaceId) return true;
  if (a.osmId && a.osmId === b.osmId) return true;
  const n = (x?: string) => (x ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  if (n(a.name) !== n(b.name)) return false;
  // Unpinned copies: same name and same address
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return n(a.address) === n(b.address);
  return Math.hypot((a.lat - b.lat) * 111_000, (a.lng - b.lng) * 111_000 * Math.cos((a.lat * Math.PI) / 180)) < 150;
}

/**
 * Each stop → every copy of it on the trip (itself included): same name and samePlace(), or the
 * same Google / OSM place under another name. Indexed by name and id, so it's linear, not every
 * stop against every other.
 */
export function copiesByItem(items: Item[]): Map<string, Item[]> {
  const key = (it: Item) => it.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const byName = new Map<string, Item[]>();
  const byGoogle = new Map<string, Item[]>();
  const byOsm = new Map<string, Item[]>();
  const add = (m: Map<string, Item[]>, k: string, it: Item) => (m.get(k) ?? m.set(k, []).get(k)!).push(it);
  const places = items.filter((it) => it.kind === "place");
  for (const it of places) {
    add(byName, key(it), it);
    if (it.googlePlaceId) add(byGoogle, it.googlePlaceId, it);
    if (it.osmId) add(byOsm, it.osmId, it);
  }
  const out = new Map<string, Item[]>();
  for (const it of places) {
    const same = (byName.get(key(it)) ?? []).filter((x) => x.id === it.id || samePlace(it, x));
    for (const x of [...(it.googlePlaceId ? (byGoogle.get(it.googlePlaceId) ?? []) : []), ...(it.osmId ? (byOsm.get(it.osmId) ?? []) : [])]) if (!same.includes(x)) same.push(x);
    out.set(it.id, same);
  }
  return out;
}

/** Set (or clear) a stop's photo, and the same photo on every other stop at that place, in one undo step. */
export function setItemImage(doc: Y.Doc, id: string, image: Item["image"], origin: EditOrigin = ME) {
  const items = doc.getMap<Y.Map<unknown>>("items");
  const me = items.get(id)?.toJSON() as Item | undefined;
  if (!me) return;
  edit(
    doc,
    () => {
      for (const [k, m] of items.entries()) {
        if (k !== id && !samePlace(me, m.toJSON() as Item)) continue;
        if (image) m.set("image", image);
        else m.delete("image");
      }
    },
    origin,
  );
}

export function removeItem(doc: Y.Doc, id: string, origin: EditOrigin = ME) {
  edit(doc, () => doc.getMap("items").delete(id), origin);
}

/**
 * Remove whatever a forwarded email added: reservations/stops tagged with its inbox ids, plus
 * (for ones added before tagging existed) reservations with the same title and date.
 * Returns how many were removed.
 */
export function removeFromEmail(doc: Y.Doc, inboxIds: string[], legacy: { title: string; startDate?: string }[] = []) {
  const ids = new Set(inboxIds);
  const res = doc.getMap<Y.Map<unknown>>("reservations");
  const items = doc.getMap<Y.Map<unknown>>("items");
  const gone: [Y.Map<Y.Map<unknown>>, string][] = [];
  for (const [id, m] of res) {
    const r = m.toJSON() as Reservation;
    if ((r.inboxId && ids.has(r.inboxId)) || (!r.inboxId && legacy.some((l) => l.title === r.title && (l.startDate ?? "") === (r.startDate ?? "")))) gone.push([res, id]);
  }
  for (const [id, m] of items) if (ids.has((m.toJSON() as Item).inboxId ?? "")) gone.push([items, id]);
  if (gone.length) edit(doc, () => gone.forEach(([map, id]) => map.delete(id)));
  return gone.length;
}

/** Remove several items in one undoable change. */
export function removeItems(doc: Y.Doc, ids: string[], origin: EditOrigin = ME) {
  edit(doc, () => ids.forEach((id) => doc.getMap("items").delete(id)), origin);
}

/** Append items to the end of `section`, keeping their current relative order. */
export function moveItems(doc: Y.Doc, ids: string[], section: string, origin: EditOrigin = ME) {
  const items = doc.getMap<Y.Map<unknown>>("items");
  const picked = [...items.values()].map((m) => m.toJSON() as Item).filter((i) => ids.includes(i.id)).sort(sortForMove);
  edit(
    doc,
    () => {
      let last = itemsIn(doc, section).filter((i) => !ids.includes(i.id)).at(-1)?.order ?? null;
      for (const it of picked) {
        last = generateKeyBetween(last, null);
        const m = items.get(it.id)!;
        m.set("section", section);
        m.set("order", last);
      }
    },
    origin,
  );
}

/** Duplicate items onto the end of `section` (new ids; photos, notes, costs copied). */
export function copyItems(doc: Y.Doc, ids: string[], section: string, origin: EditOrigin = ME): string[] {
  const items = doc.getMap<Y.Map<unknown>>("items");
  const picked = [...items.values()].map((m) => m.toJSON() as Item).filter((i) => ids.includes(i.id)).sort(sortForMove);
  const out: string[] = [];
  edit(
    doc,
    () => {
      let last = itemsIn(doc, section).at(-1)?.order ?? null;
      for (const it of picked) {
        last = generateKeyBetween(last, null);
        const id = nanoid(10);
        const m = new Y.Map<unknown>();
        for (const [k, v] of Object.entries({ ...it, id, section, order: last, createdAt: Date.now() })) if (v !== undefined) m.set(k, v);
        items.set(id, m);
        out.push(id);
      }
    },
    origin,
  );
  return out;
}

/* ---- Day drafts: fork a day, edit the copy, compare, then make one the day's plan ---- */

/** Copy the stops of `fromSection` (the day, or another draft) into a new draft for `date`. */
export function forkDay(doc: Y.Doc, date: string, fromSection: string, name: string, origin: EditOrigin = ME): string {
  const id = nanoid(8);
  const items = doc.getMap<Y.Map<unknown>>("items");
  const drafts = doc.getMap<Y.Map<unknown>>("drafts");
  const dayStarts = doc.getMap("meta").get("dayStarts") as Record<string, string> | undefined;
  const fromDraft = isDraftSection(fromSection) ? drafts.get(fromSection.slice("draft:".length)) : undefined;
  const start = (fromDraft?.get("dayStart") as string | undefined) ?? dayStarts?.[date];
  edit(
    doc,
    () => {
      const d = new Y.Map<unknown>();
      d.set("date", date);
      d.set("name", name);
      d.set("createdAt", Date.now());
      if (start) d.set("dayStart", start);
      drafts.set(id, d);
      for (const it of itemsIn(doc, fromSection)) {
        const m = new Y.Map<unknown>();
        const copy = { ...it, id: nanoid(10), section: draftSection(id), createdAt: Date.now() };
        for (const [k, v] of Object.entries(copy)) if (v !== undefined) m.set(k, v);
        items.set(copy.id, m);
      }
    },
    origin,
  );
  return id;
}

export const DEFAULT_PLAN_NAME = "Original";
export const mainPlanName = (meta: TripMeta, date: string) => meta.planNames?.[date] || DEFAULT_PLAN_NAME;

/** "Draft 3": one past the highest draft number used on that day, so names never repeat. */
export function nextDraftName(drafts: DayDraft[], date: string) {
  const used = drafts.filter((d) => d.date === date).map((d) => Number(/^Draft (\d+)$/.exec(d.name)?.[1] ?? 0));
  return `Draft ${Math.max(0, ...used) + 1}`;
}

/** The start time set for a day's plan: the draft's own, else the day's. Undefined = the default. */
export function dayStartOf(state: Pick<TripState, "meta" | "drafts">, date: string, draftId?: string): string | undefined {
  if (draftId) return state.drafts.find((d) => d.id === draftId)?.dayStart ?? state.meta.dayStarts?.[date];
  return state.meta.dayStarts?.[date];
}

/** Sets (or clears, with undefined) the start time of one draft's plan. */
export function setDraftStart(doc: Y.Doc, id: string, time: string | undefined, origin: EditOrigin = ME) {
  const d = doc.getMap<Y.Map<unknown>>("drafts").get(id);
  if (!d) return;
  edit(
    doc,
    () => {
      if (time) d.set("dayStart", time);
      else d.delete("dayStart");
    },
    origin,
  );
}

export function renameDraft(doc: Y.Doc, id: string, name: string, origin: EditOrigin = ME) {
  const d = doc.getMap<Y.Map<unknown>>("drafts").get(id);
  if (d && name.trim()) edit(doc, () => d.set("name", name.trim()), origin);
}

/** Throw a draft away, with its stops. */
export function deleteDraft(doc: Y.Doc, id: string, origin: EditOrigin = ME) {
  const items = doc.getMap<Y.Map<unknown>>("items");
  edit(
    doc,
    () => {
      for (const it of itemsIn(doc, draftSection(id))) items.delete(it.id);
      doc.getMap("drafts").delete(id);
    },
    origin,
  );
}

/**
 * "Push to main": swap the draft with the day's plan. Each keeps its own name: the draft's stops
 * (and name) become the day's plan, the old plan (and its name) becomes a draft. One undo step.
 */
export function adoptDraft(doc: Y.Doc, id: string, origin: EditOrigin = ME) {
  const drafts = doc.getMap<Y.Map<unknown>>("drafts");
  const meta = drafts.get(id)?.toJSON() as DayDraft | undefined;
  if (!meta) return;
  const items = doc.getMap<Y.Map<unknown>>("items");
  const day = daySection(meta.date);
  const tripMeta = doc.getMap("meta");
  const names = { ...((tripMeta.get("planNames") as Record<string, string> | undefined) ?? {}) };
  const keepAs = names[meta.date] || DEFAULT_PLAN_NAME;
  const starts = { ...((tripMeta.get("dayStarts") as Record<string, string> | undefined) ?? {}) };
  const mainStart = starts[meta.date];
  const draftStart = meta.dayStart ?? mainStart;
  edit(
    doc,
    () => {
      const current = itemsIn(doc, day);
      names[meta.date] = meta.name;
      tripMeta.set("planNames", names);
      if (draftStart) starts[meta.date] = draftStart;
      else delete starts[meta.date];
      tripMeta.set("dayStarts", starts);
      if (current.length) {
        const keepId = nanoid(8);
        const d = new Y.Map<unknown>();
        d.set("date", meta.date);
        d.set("name", keepAs);
        d.set("createdAt", Date.now());
        if (mainStart) d.set("dayStart", mainStart);
        drafts.set(keepId, d);
        for (const it of current) items.get(it.id)!.set("section", draftSection(keepId));
      } else for (const it of current) items.delete(it.id);
      for (const it of itemsIn(doc, draftSection(id))) items.get(it.id)!.set("section", day);
      drafts.delete(id);
    },
    origin,
  );
}

// Keep trip order when moving a selection that spans days: by section, then position
const sortForMove = (a: Item, b: Item) => (a.section === b.section ? byOrder(a, b) : a.section < b.section ? -1 : 1);

/** Move an item into `section` at position `index` (counted without the moved item). `patch` lands in the same edit. */
export function moveItem(doc: Y.Doc, id: string, section: string, index: number, origin: EditOrigin = ME, patch: Partial<Omit<Item, "id">> = {}) {
  const siblings = itemsIn(doc, section, id);
  const i = Math.max(0, Math.min(index, siblings.length));
  const order = generateKeyBetween(siblings[i - 1]?.order ?? null, siblings[i]?.order ?? null);
  updateItem(doc, id, { ...patch, section, order }, origin);
}

export function updateMeta(doc: Y.Doc, patch: Partial<TripMeta>, origin: EditOrigin = ME) {
  edit(
    doc,
    () => {
      const m = doc.getMap("meta");
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) m.set(k, v);
    },
    origin,
  );
}

/* ---- Renaming a trip person: everything that names them follows, in one undoable change ---- */

type Rec = Record<string, any>;
/** Record fields holding one person's name */
const NAME_FIELDS = ["traveler", "costPaidBy", "paidBy", "addedBy", "removedBy"] as const;
/** Record fields holding a list of names */
const NAME_LIST_FIELDS = ["who", "costSplit", "splitWith", "votes"] as const;
/** Record fields holding an object keyed by name */
const NAME_KEYED_FIELDS = ["shares", "interest"] as const;
const RECORD_MAPS = ["items", "reservations", "expenses", "drafts"] as const;

/**
 * Rename a trip person (`from` → `to`) everywhere the trip names them: the people list, booking
 * aliases, stops (who / ride / cost payer and split), bookings, expenses (payer, split, uneven
 * shares, receipt lines) and idea answers. Returns false when nothing can change: empty or unchanged
 * name, a name already on the trip, or `from` not on the trip. `tripId` also renames this device's
 * saved "me" and viewing person for the trip.
 */
export function renameTraveler(doc: Y.Doc, from: string, to: string, origin: EditOrigin = ME, tripId?: string): boolean {
  const next = to.trim();
  const meta = doc.getMap("meta");
  if (readOnly.has(doc) || !next || next === from) return false;
  const people = (meta.get("travelers") as string[] | undefined) ?? [];
  // A trip with no people list has one person, the one shown (see travelersOf)
  const list = people.length ? people : [from];
  if (!list.includes(from) || list.includes(next)) return false;

  const rn = (s: string) => (s === from ? next : s);
  const uniq = (xs: string[]) => [...new Set(xs.map(rn))];
  const renameRecord = (rec: Rec): Rec => {
    const out: Rec = { ...rec };
    for (const k of NAME_FIELDS) if (out[k] === from) out[k] = next;
    for (const k of NAME_LIST_FIELDS) if (Array.isArray(out[k])) out[k] = uniq(out[k]);
    if (out.ride?.by === from) out.ride = { ...out.ride, by: next };
    for (const k of NAME_KEYED_FIELDS) if (out[k] && typeof out[k] === "object") out[k] = Object.fromEntries(Object.entries(out[k]).map(([p, v]) => [rn(p), v]));
    if (Array.isArray(out.receipt?.items)) out.receipt = { ...out.receipt, items: out.receipt.items.map((it: Rec) => (Array.isArray(it.who) ? { ...it, who: uniq(it.who) } : it)) };
    return out;
  };

  edit(doc, () => {
    meta.set("travelers", people.length ? people.map(rn) : [next]);
    const aliases = meta.get("travelerAliases") as Record<string, string> | undefined;
    if (aliases && Object.values(aliases).includes(from)) meta.set("travelerAliases", Object.fromEntries(Object.entries(aliases).map(([k, v]) => [k, rn(v)])));
    const wallets = storedWallets(doc);
    if (wallets.some((w) => w.owner === from)) meta.set("wallets", wallets.map((w) => (w.owner === from ? { ...w, owner: next } : w)));
    for (const name of RECORD_MAPS) {
      doc.getMap<Y.Map<unknown>>(name).forEach((m) => {
        const before = m.toJSON() as Rec;
        const after = renameRecord(before);
        // Only fields that actually changed are written
        for (const k of Object.keys(after)) if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) m.set(k, after[k]);
      });
    }
  }, origin);

  if (tripId) renameStoredPerson(tripId, from, next);
  return true;
}

/** This device's saved "me" and viewing person for a trip, if they were the renamed person. */
function renameStoredPerson(tripId: string, from: string, to: string) {
  for (const key of [`tp-viewing-${tripId}`, `tp-me-${tripId}`]) {
    try {
      if (localStorage.getItem(key) === from) localStorage.setItem(key, to);
    } catch {
      /* private mode: the stored person just falls back to the first on the trip */
    }
  }
  // useMe (lib/protoTripLayout) re-reads the stored "me" on this event
  try {
    window.dispatchEvent(new Event("tp-me"));
  } catch {
    /* no window (tests) */
  }
}

export function renameList(doc: Y.Doc, listId: string, title: string) {
  const l = doc.getMap<Y.Map<unknown>>("lists").get(listId);
  if (l) edit(doc, () => l.set("title", title));
}

/** Delete a list section and everything in it, in one undoable change. */
export function removeList(doc: Y.Doc, listId: string, origin: EditOrigin = ME) {
  const items = doc.getMap<Y.Map<unknown>>("items");
  edit(
    doc,
    () => {
      for (const it of itemsIn(doc, listSection(listId))) items.delete(it.id);
      doc.getMap("lists").delete(listId);
    },
    origin,
  );
}

/** Adds a list at the end; returns its id. */
export function addList(doc: Y.Doc, title: string): string {
  const lists = [...doc.getMap<Y.Map<unknown>>("lists").values()].map((m) => m.get("order") as string).sort();
  const id = nanoid(8);
  edit(doc, () => {
    const l = new Y.Map<unknown>();
    l.set("title", title);
    l.set("order", generateKeyBetween(lists.at(-1) ?? null, null));
    doc.getMap<Y.Map<unknown>>("lists").set(id, l);
  });
  return id;
}

const TITLES = /\b(mr|mrs|ms|miss|mx|dr|prof|sir|madam|mstr|master)\b\.?/g;
/** "MR VISHAL MONTEIRO" → "vishal monteiro" (titles, punctuation and case dropped). */
export const travelerKey = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(TITLES, " ")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Which of the trip's people a printed passenger/guest name is: a remembered alias, the same
 * name, or a person whose name's words all appear in it ("Vishal" ⊂ "Mr Vishal Monteiro").
 * Only an unambiguous match counts; otherwise the printed name is kept.
 */
export function matchTraveler(raw: string | undefined, travelers: string[], aliases: Record<string, string> = {}): string | undefined {
  if (!raw?.trim()) return raw;
  const key = travelerKey(raw);
  if (aliases[key] && travelers.includes(aliases[key])) return aliases[key];
  const exact = travelers.find((t) => travelerKey(t) === key);
  if (exact) return exact;
  const words = new Set(key.split(" "));
  const hits = travelers.filter((t) => {
    const tw = travelerKey(t).split(" ").filter(Boolean);
    return tw.length > 0 && tw.every((w) => words.has(w));
  });
  return hits.length === 1 ? hits[0] : raw.trim();
}
