import * as Y from "yjs";
import { historyArray, type HistoryChange, type HistoryEntry } from "./history";

/*
 * Plan snapshots for the trip time-lapse: the itinerary as it was right before the trip ("before")
 * and as it ended up ("after"). Stored in the trip doc's `snapshots` map as plain JSON, so they sync
 * like everything else. Also a pure diff of two snapshots.
 *
 * This file is bundled into the Worker, so it may import only yjs and ./history.
 */

export type SnapshotKind = "before" | "after";

export interface SnapItem {
  id: string;
  kind: string;
  name: string;
  section: string;
  order: string;
  startTime?: string;
  endTime?: string;
  lat?: number;
  lng?: number;
  category?: string;
}

export interface SnapBooking {
  id: string;
  type: string;
  title: string;
  startDate?: string;
  startTime?: string;
  endDate?: string;
  endTime?: string;
  from?: string;
  to?: string;
}

export interface TripSnapshot {
  kind: SnapshotKind;
  at: number;
  manual: boolean;
  reconstructed?: boolean;
  partial?: boolean;
  startDate?: string;
  endDate?: string;
  /** Day sections and lists only (draft plans are skipped). */
  items: SnapItem[];
  reservations: SnapBooking[];
}

/** Origin of the snapshot writes: history.ts never logs it, and the undo manager doesn't track it. */
export const SNAPSHOT_ORIGIN = { by: "snapshot" } as const;

type Rec = Record<string, any>;
interface Records {
  meta: Rec;
  items: Record<string, Rec>;
  reservations: Record<string, Rec>;
}

const isStop = (section: unknown): section is string =>
  typeof section === "string" && (section.startsWith("day:") || section.startsWith("list:"));

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function stopOf(id: string, r: Rec): SnapItem | null {
  if (!isStop(r.section)) return null;
  const s: SnapItem = { id, kind: str(r.kind) ?? "place", name: str(r.name) ?? "", section: r.section, order: str(r.order) ?? "" };
  const start = str(r.startTime);
  const end = str(r.endTime);
  const cat = str(r.category);
  if (start) s.startTime = start;
  if (end) s.endTime = end;
  if (num(r.lat) !== undefined) s.lat = num(r.lat);
  if (num(r.lng) !== undefined) s.lng = num(r.lng);
  if (cat) s.category = cat;
  return s;
}

function bookingOf(id: string, r: Rec): SnapBooking {
  const b: SnapBooking = { id, type: str(r.type) ?? "other", title: str(r.title) ?? "" };
  for (const k of ["startDate", "startTime", "endDate", "endTime", "from", "to"] as const) {
    const v = str(r[k]);
    if (v) b[k] = v;
  }
  return b;
}

const byOrder = (a: SnapItem, b: SnapItem) => (a.section < b.section ? -1 : a.section > b.section ? 1 : a.order < b.order ? -1 : a.order > b.order ? 1 : 0);

function toSnapshot(kind: SnapshotKind, at: number, manual: boolean, r: Records, extra: { reconstructed?: boolean; partial?: boolean } = {}): TripSnapshot {
  const items = Object.entries(r.items)
    .map(([id, v]) => stopOf(id, v))
    .filter((s): s is SnapItem => s !== null)
    .sort(byOrder);
  const reservations = Object.entries(r.reservations)
    .map(([id, v]) => bookingOf(id, v))
    .sort((a, b) => `${a.startDate ?? ""}${a.startTime ?? ""}${a.id}`.localeCompare(`${b.startDate ?? ""}${b.startTime ?? ""}${b.id}`));
  const snap: TripSnapshot = { kind, at, manual, items, reservations };
  const startDate = str(r.meta.startDate);
  const endDate = str(r.meta.endDate);
  if (startDate) snap.startDate = startDate;
  if (endDate) snap.endDate = endDate;
  if (extra.reconstructed) snap.reconstructed = true;
  if (extra.partial) snap.partial = true;
  return snap;
}

function liveRecords(doc: Y.Doc): Records {
  return {
    meta: doc.getMap("meta").toJSON(),
    items: doc.getMap("items").toJSON(),
    reservations: doc.getMap("reservations").toJSON(),
  };
}

/** Put one history change back the way it was. Only items, reservations and the trip's dates matter here. */
function undoChange(r: Records, c: HistoryChange) {
  const parse = (s: string) => JSON.parse(s);
  if (c.map === "meta") {
    if (c.key !== "startDate" && c.key !== "endDate") return;
    if (c.before === null) delete r.meta[c.key];
    else r.meta[c.key] = parse(c.before);
    return;
  }
  if (c.map !== "items" && c.map !== "reservations") return;
  const target = c.map === "items" ? r.items : r.reservations;
  if (c.before === null) delete target[c.key];
  else target[c.key] = parse(c.before);
}

/** The trip as it is now, built from the doc without saving anything. */
export function liveSnapshot(doc: Y.Doc, kind: SnapshotKind, manual: boolean, at: number = Date.now()): TripSnapshot {
  return toSnapshot(kind, at, manual, liveRecords(doc));
}

/**
 * The trip as it was at time `at`: the current records with every history entry from `at` onward
 * undone, newest first. `partial` means the log's oldest kept entry is newer than `at` (the log was
 * trimmed), so the result starts from that entry's time instead.
 */
export function snapshotFromHistory(doc: Y.Doc, at: number, kind: SnapshotKind = "before"): TripSnapshot {
  const r = liveRecords(doc);
  const log = historyArray(doc).toArray() as HistoryEntry[];
  const undo = log.filter((e) => e.at >= at).sort((a, b) => b.at - a.at);
  for (const e of undo) for (const c of [...e.changes].reverse()) undoChange(r, c);
  const oldest = log[0];
  const partial = oldest ? oldest.at > at : Object.keys(r.items).length > 0;
  return toSnapshot(kind, at, false, r, { reconstructed: true, partial });
}

/** Stored snapshots of this trip (absent ones are missing from the result). */
export function readSnapshots(doc: Y.Doc): { before?: TripSnapshot; after?: TripSnapshot } {
  const m = doc.getMap("snapshots");
  const out: { before?: TripSnapshot; after?: TripSnapshot } = {};
  for (const kind of ["before", "after"] as const) {
    const v = m.get(kind);
    if (v && typeof v === "object") out[kind] = v as TripSnapshot;
  }
  return out;
}

/**
 * Stores a snapshot. An automatic one (manual false) never replaces an existing snapshot of its kind;
 * a manual one always does. Returns whether it was stored.
 */
export function storeSnapshot(doc: Y.Doc, snap: TripSnapshot): boolean {
  if (!snap.manual && readSnapshots(doc)[snap.kind]) return false;
  // Plain JSON only: Y stores the value as-is, and undefined fields have no JSON form
  const value = JSON.parse(JSON.stringify(snap)) as TripSnapshot;
  doc.transact(() => doc.getMap("snapshots").set(snap.kind, value), SNAPSHOT_ORIGIN);
  return true;
}

/** Takes a snapshot of the trip as it is now (see storeSnapshot for the replace rule). */
export function takeSnapshot(doc: Y.Doc, kind: SnapshotKind, manual: boolean): boolean {
  if (!manual && readSnapshots(doc)[kind]) return false;
  return storeSnapshot(doc, liveSnapshot(doc, kind, manual));
}

/* ---- Diff ---- */

export interface MovedStop {
  id: string;
  name: string;
  from: string;
  to: string;
}
export interface RetimedStop {
  id: string;
  name: string;
  from: { startTime?: string; endTime?: string };
  to: { startTime?: string; endTime?: string };
}
export interface RenamedStop {
  id: string;
  section: string;
  from: string;
  to: string;
}
export type BookingField = "date" | "time" | "from" | "to";
export interface BookingChange {
  id: string;
  title: string;
  fields: BookingField[];
  before: SnapBooking;
  after: SnapBooking;
}
export interface SectionDiff {
  before: SnapItem[];
  after: SnapItem[];
  /** Stops added, moved, retimed or renamed here, and stops dropped or moved out of here. */
  changes: number;
}
export interface DayDiff extends SectionDiff {
  date: string;
}
export interface ListDiff extends SectionDiff {
  section: string;
}
export interface SnapshotDiff {
  added: SnapItem[];
  removed: SnapItem[];
  moved: MovedStop[];
  retimed: RetimedStop[];
  renamed: RenamedStop[];
  resAdded: SnapBooking[];
  resRemoved: SnapBooking[];
  resChanged: BookingChange[];
  days: DayDiff[];
  lists: ListDiff[];
  /** Stops in `a` that are still in `b` with nothing changed about them. */
  kept: number;
  /** Stops in `a`. */
  total: number;
}

/** Every ISO date from start to end (inclusive), capped like dates.ts. */
function rangeOf(start?: string, end?: string): string[] {
  if (!start || !end || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return [];
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00Z`);
  for (let i = 0; i < 120; i++) {
    const iso = d.toISOString().slice(0, 10);
    if (iso > end) break;
    out.push(iso);
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const sectionItems = (s: SnapshotLike, section: string) => s.items.filter((i) => i.section === section).sort((x, y) => (x.order < y.order ? -1 : x.order > y.order ? 1 : 0));
type SnapshotLike = Pick<TripSnapshot, "items" | "startDate" | "endDate" | "reservations">;

/** What changed from `a` (before) to `b` (after). Pure: safe to call on any two snapshots. */
export function diffSnapshots(a: SnapshotLike, b: SnapshotLike): SnapshotDiff {
  const A = new Map(a.items.map((i) => [i.id, i]));
  const B = new Map(b.items.map((i) => [i.id, i]));
  const added: SnapItem[] = [];
  const removed: SnapItem[] = [];
  const moved: MovedStop[] = [];
  const retimed: RetimedStop[] = [];
  const renamed: RenamedStop[] = [];

  for (const [id, j] of B) if (!A.has(id)) added.push(j);
  let kept = 0;
  for (const [id, i] of A) {
    const j = B.get(id);
    if (!j) {
      removed.push(i);
      continue;
    }
    let same = true;
    if (i.section !== j.section) {
      moved.push({ id, name: j.name, from: i.section, to: j.section });
      same = false;
    }
    if (i.startTime !== j.startTime || i.endTime !== j.endTime) {
      retimed.push({ id, name: j.name, from: { startTime: i.startTime, endTime: i.endTime }, to: { startTime: j.startTime, endTime: j.endTime } });
      same = false;
    }
    if (i.name !== j.name) {
      renamed.push({ id, section: j.section, from: i.name, to: j.name });
      same = false;
    }
    if (same) kept++;
  }

  const movedIds = new Set(moved.map((m) => m.id));
  const retimedIds = new Set(retimed.map((r) => r.id));
  const renamedIds = new Set(renamed.map((r) => r.id));
  const addedIds = new Set(added.map((i) => i.id));
  const removedIds = new Set(removed.map((i) => i.id));

  const sectionDiff = (section: string) => {
    const before = sectionItems(a, section);
    const after = sectionItems(b, section);
    let changes = 0;
    for (const i of after) {
      if (addedIds.has(i.id) || movedIds.has(i.id)) changes++;
      if (retimedIds.has(i.id)) changes++;
      if (renamedIds.has(i.id)) changes++;
    }
    for (const i of before) if (removedIds.has(i.id) || movedIds.has(i.id)) changes++;
    return { before, after, changes };
  };

  const dates = new Set<string>([...rangeOf(a.startDate, a.endDate), ...rangeOf(b.startDate, b.endDate)]);
  for (const s of [a, b]) for (const i of s.items) if (i.section.startsWith("day:")) dates.add(i.section.slice(4));
  const days: DayDiff[] = [...dates].sort().map((date) => ({ date, ...sectionDiff(`day:${date}`) }));

  const listSections = new Set<string>();
  for (const s of [a, b]) for (const i of s.items) if (i.section.startsWith("list:")) listSections.add(i.section);
  const lists: ListDiff[] = [...listSections].sort().map((section) => ({ section, ...sectionDiff(section) }));

  const RA = new Map(a.reservations.map((r) => [r.id, r]));
  const RB = new Map(b.reservations.map((r) => [r.id, r]));
  const resAdded = [...RB].filter(([id]) => !RA.has(id)).map(([, r]) => r);
  const resRemoved = [...RA].filter(([id]) => !RB.has(id)).map(([, r]) => r);
  const resChanged: BookingChange[] = [];
  for (const [id, x] of RA) {
    const y = RB.get(id);
    if (!y) continue;
    const fields: BookingField[] = [];
    if (x.startDate !== y.startDate || x.endDate !== y.endDate) fields.push("date");
    if (x.startTime !== y.startTime || x.endTime !== y.endTime) fields.push("time");
    if (x.from !== y.from) fields.push("from");
    if (x.to !== y.to) fields.push("to");
    if (fields.length) resChanged.push({ id, title: y.title, fields, before: x, after: y });
  }

  return {
    added: added.sort(byOrder),
    removed: removed.sort(byOrder),
    moved,
    retimed,
    renamed,
    resAdded,
    resRemoved,
    resChanged,
    days,
    lists,
    kept,
    total: a.items.length,
  };
}
