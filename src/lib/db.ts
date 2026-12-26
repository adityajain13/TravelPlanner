import Dexie, { type EntityTable } from "dexie";
import type { TripStatus } from "./tripStatus";

// Dexie holds the device-local, non-collaborative data.
// Trip contents live in per-trip Yjs docs (see trips.ts); `trips` here is just an index
// so the home screen can list trips without opening every doc.

export interface TripIndexRow {
  id: string;
  title: string;
  destination: string;
  startDate: string;
  endDate: string;
  /** Planning, booked or done (unset: derived from the dates, see statusOf). Not indexed. */
  status?: TripStatus;
  updatedAt: number;
  /** Set when this trip was opened from someone else's share link (no login needed). */
  shareToken?: string;
  role?: "view" | "edit";
  /** Set when someone else owns this trip and shared it with your account (their email). */
  owner?: string;
  /** Small cover photo for the trip list (null: the trip has none; unset: not read from the trip yet). Not indexed. */
  cover?: string | null;
  /** Lowercase ISO country of the destination (meta.countryCode). Not indexed. */
  countryCode?: string;
  /** The trip's first traveller, "you" (meta.travelers[0]); the trips page greets you by it. Not indexed. */
  me?: string;
  /** Hue 0–360 of the cover photo (meta.coverHue.h): per-trip accent colour. Not indexed. */
  hue?: number;
  /** Which of the fields above have been read from the trip doc (backfill runs while this isn't INDEX_VERSION). */
  ix?: number;
}

/** Bump when TripIndexRow gains fields mirrored from the trip doc, so the trips page re-reads old rows once. */
export const INDEX_VERSION = 3;

export interface RegionRow {
  tripId: string;
  bbox: [number, number, number, number]; // w, s, e, n
  maxZoom: number;
  tiles: number;
  bytes: number;
  savedAt: number;
}

export interface RouteRow {
  key: string;
  result: import("./routing").LegResult;
  fetchedAt: number;
}

/** A day card's map picture, saved with its trip (see dayMaps.ts). */
export interface DayMapRow {
  id: string; // trip id | key
  tripId: string;
  key: string; // theme and the day's points
  url: string;
  pts: [number, number][];
  savedAt: number;
  shared: 0 | 1; // the trip on the server has it too
}

/** Walking area around a point (ring of [lng, lat]); own table, as routes' type is LegResult. */
export interface WalkAreaRow {
  key: string;
  ring: [number, number][];
  fetchedAt: number;
}

export interface SettingRow {
  key: string;
  value: unknown;
}

export const db = new Dexie("travelplanner") as Dexie & {
  trips: EntityTable<TripIndexRow, "id">;
  settings: EntityTable<SettingRow, "key">;
  regions: EntityTable<RegionRow, "tripId">;
  routes: EntityTable<RouteRow, "key">;
  walkAreas: EntityTable<WalkAreaRow, "key">;
  dayMaps: EntityTable<DayMapRow, "id">;
};

db.version(1).stores({
  trips: "id, updatedAt, startDate",
  settings: "key",
});

db.version(2).stores({
  trips: "id, updatedAt, startDate",
  settings: "key",
  regions: "tripId",
  // Reserved: inbox (email-imported bookings awaiting review)
});

db.version(3).stores({
  trips: "id, updatedAt, startDate",
  settings: "key",
  regions: "tripId",
  routes: "key", // cached leg geometries (derived data, safe to clear)
});

db.version(4).stores({
  trips: "id, updatedAt, startDate",
  settings: "key",
  regions: "tripId",
  routes: "key",
  walkAreas: "key", // "how far can I walk" rings (derived data, safe to clear)
});

db.version(5).stores({
  trips: "id, updatedAt, startDate",
  settings: "key",
  regions: "tripId",
  routes: "key",
  walkAreas: "key",
  dayMaps: "id, tripId",
});
