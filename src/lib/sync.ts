import { useEffect, useState } from "react";
import type * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { db } from "./db";
import { api, type ServerTrip } from "./api";
import { backfillIndex, openTrip } from "./trips";

/*
 * Live sync: the trip's local Y.Doc (already persisted offline) is attached to its Durable
 * Object over a WebSocket. Edits made offline merge automatically on reconnect.
 * Owners authenticate with the session cookie; collaborators with ?share=<token>.
 */

const wsBase = () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/travelplanner/api/sync`;

export type SyncStatus = "connecting" | "online" | "offline";

function connect(id: string, doc: Y.Doc, shareToken?: string) {
  return new WebsocketProvider(wsBase(), id, doc, {
    params: shareToken ? { share: shareToken } : {},
    maxBackoffTime: 10000,
  });
}

export function useSync(id: string | undefined, doc: Y.Doc | null, opts: { shareToken?: string; enabled: boolean }) {
  const [status, setStatus] = useState<SyncStatus>(navigator.onLine ? "connecting" : "offline");
  const [synced, setSynced] = useState(false);

  useEffect(() => {
    if (!id || !doc || !opts.enabled) return;
    const p = connect(id, doc, opts.shareToken);
    const onStatus = ({ status: s }: { status: string }) =>
      setStatus(s === "connected" ? "online" : navigator.onLine ? "connecting" : "offline");
    const onSync = (v: boolean) => setSynced(v);
    const net = () => setStatus((s) => (navigator.onLine ? (s === "offline" ? "connecting" : s) : "offline"));
    p.on("status", onStatus);
    p.on("sync", onSync);
    window.addEventListener("online", net);
    window.addEventListener("offline", net);
    return () => {
      p.off("status", onStatus);
      p.off("sync", onSync);
      window.removeEventListener("online", net);
      window.removeEventListener("offline", net);
      p.destroy();
    };
  }, [id, doc, opts.shareToken, opts.enabled]);

  return { status, synced };
}

/**
 * Called on the home screen when logged in and online:
 *  - trips that exist on the server but not on this device get listed (contents sync on open)
 *  - trips created on this device but not yet on the server get pushed up
 */
export async function reconcileTrips() {
  const { trips: remote } = await api<{ trips: ServerTrip[] }>("/trips");
  const local = await db.trips.toArray();
  const localIds = new Set(local.map((t) => t.id));
  const remoteIds = new Set(remote.map((t) => t.id));

  const row = (t: ServerTrip) => ({
        id: t.id,
        title: t.title,
        destination: t.destination ?? "",
        startDate: t.start_date ?? "",
        endDate: t.end_date ?? "",
        status: t.status ?? undefined,
        updatedAt: t.updated_at,
        ...(t.owner ? { owner: t.owner, role: t.role } : {}),
      });
  await db.trips.bulkPut(remote.filter((t) => !localIds.has(t.id)).map(row));
  // Shared-with-me trips: keep role/owner current; drop ones you were removed from
  for (const t of remote.filter((t) => t.owner && localIds.has(t.id))) await db.trips.update(t.id, { owner: t.owner, role: t.role });
  for (const t of local.filter((t) => t.owner && !remoteIds.has(t.id))) await db.trips.delete(t.id);
  // A status set on another device shows up here without opening the trip (newer server copy wins)
  const localById = new Map(local.map((t) => [t.id, t]));
  for (const t of remote) {
    const l = localById.get(t.id);
    if (l && t.status && t.status !== l.status && t.updated_at > l.updatedAt) await db.trips.update(t.id, { status: t.status });
  }

  const toPush = local.filter((t) => !t.shareToken && !t.owner && !remoteIds.has(t.id));
  for (const t of toPush) await pushTrip(t.id);
}

/** Uploads one trip's local doc to its Durable Object and waits (up to 8 s) until the server has it. */
export async function pushTrip(id: string): Promise<void> {
  const local = await db.trips.get(id);
  const { doc, ready } = openTrip(id);
  await ready;
  await new Promise<void>((resolve) => {
    const p = connect(id, doc, local?.shareToken);
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      p.destroy();
      resolve();
    };
    p.on("sync", (s: boolean) => s && setTimeout(done, 300));
    setTimeout(done, 8000);
  });
}

/**
 * Trip list: cover, country etc. of one trip. On a new device the trip isn't here yet, so it is downloaded first;
 * openTrip's observer then fills the row (and the trip opens offline from now on).
 */
export async function fillIndex(id: string, canSync: boolean): Promise<void> {
  if (!(await backfillIndex(id)) && canSync && navigator.onLine) await pushTrip(id);
}
