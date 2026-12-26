import { api } from "./api";
import { db } from "./db";
import { miniMapKey, snapshotDay, type MiniMap } from "./miniMaps";
import { shareQuery } from "./shareToken";
import type { Theme } from "./theme";

/*
 * The overview's day-card maps, saved with the trip. Looked up in this order: memory, this device,
 * the trip on the server (made by another device or traveller), and only then drawn from map tiles.
 */

type Points = [number, number][];

const MAX_PER_TRIP = 300;
const ready = new Map<string, MiniMap>();

/** The day's map if it's already at hand (no waiting). */
export const readyMap = (points: Points, theme: Theme): MiniMap | undefined => ready.get(miniMapKey(points, theme));

const path = (tripId: string, extra: Record<string, string> = {}) => `/daymaps/${tripId}?${new URLSearchParams({ ...extra, ...shareQuery() })}`;
const rowId = (tripId: string, key: string) => `${tripId}|${key}`;

async function keep(tripId: string, key: string, m: MiniMap, shared: boolean) {
  await db.dayMaps.put({ id: rowId(tripId, key), tripId, key, url: m.url, pts: m.pts, savedAt: Date.now(), shared: shared ? 1 : 0 });
  const rows = await db.dayMaps.where("tripId").equals(tripId).count();
  if (rows <= MAX_PER_TRIP) return;
  const old = await db.dayMaps.where("tripId").equals(tripId).sortBy("savedAt");
  await db.dayMaps.bulkDelete(old.slice(0, rows - MAX_PER_TRIP).map((r) => r.id));
}

async function share(tripId: string, key: string, m: MiniMap): Promise<boolean> {
  try {
    await api(path(tripId), { method: "POST", body: JSON.stringify({ key, url: m.url, pts: m.pts }) });
    return true;
  } catch {
    return false; // offline or not signed in: tried again next time the trip opens
  }
}

// The server's pictures are asked for once per trip and theme (again after a failure)
const asked = new Map<string, Promise<void>>();
function fromServer(tripId: string, theme: Theme): Promise<void> {
  const id = `${tripId}|${theme}`;
  let p = asked.get(id);
  if (!p) {
    p = api<{ maps: ({ key: string } & MiniMap)[] }>(path(tripId, { theme })).then(async ({ maps }) => {
      for (const { key, url, pts } of maps) {
        if (ready.has(key)) continue;
        ready.set(key, { url, pts });
        await keep(tripId, key, { url, pts }, true).catch(() => undefined);
      }
    });
    asked.set(id, p);
    p.catch(() => asked.delete(id));
  }
  return p.catch(() => undefined);
}

/** Brings the saved maps for these days into memory: from this device, then the server for any it lacks. */
export async function loadSavedMaps(tripId: string, days: Points[], theme: Theme): Promise<void> {
  const missing = () => days.map((d) => miniMapKey(d, theme)).filter((k) => !ready.has(k));
  const want = missing();
  if (!want.length) return;
  const rows = await db.dayMaps.bulkGet(want.map((k) => rowId(tripId, k))).catch(() => []);
  for (const r of rows) if (r) ready.set(r.key, { url: r.url, pts: r.pts });
  if (missing().length && navigator.onLine) await fromServer(tripId, theme);
}

/** Uploads maps this device drew while it couldn't reach the server. */
export async function shareLeftovers(tripId: string): Promise<void> {
  if (!navigator.onLine) return;
  const rows = await db.dayMaps.where("tripId").equals(tripId).filter((r) => !r.shared).toArray();
  for (const r of rows) {
    if (!(await share(tripId, r.key, r))) return;
    await db.dayMaps.update(r.id, { shared: 1 });
  }
}

const drawing = new Map<string, Promise<MiniMap | null>>();
/** The day's map: a saved one, or drawn now and saved with the trip (`canSave`: this person can edit it). */
export function dayMap(tripId: string, points: Points, theme: Theme, canSave: boolean): Promise<MiniMap | null> {
  const key = miniMapKey(points, theme);
  const have = ready.get(key);
  if (have) return Promise.resolve(have);
  let p = drawing.get(key);
  if (!p) {
    p = snapshotDay(points, theme)
      .then((m) => {
        if (!m) return null;
        ready.set(key, m);
        // Shown without waiting for the save
        if (!m.partial)
          void (async () => {
            await keep(tripId, key, m, false);
            if (canSave && (await share(tripId, key, m))) await db.dayMaps.update(rowId(tripId, key), { shared: 1 });
          })().catch(() => undefined);
        return m;
      })
      .finally(() => drawing.delete(key));
    drawing.set(key, p);
  }
  return p;
}
