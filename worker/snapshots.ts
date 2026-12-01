import type { Env } from "./util";

/*
 * Daily cron (see index.ts): takes the plan snapshots the trip time-lapse compares. "before" for trips
 * starting today or tomorrow, "after" for trips that ended yesterday or the day before. Each trip's own
 * Durable Object takes it, and an automatic snapshot never replaces one that exists.
 */

const isoDay = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

export async function autoSnapshots(env: Env): Promise<void> {
  try {
    const [starting, ended] = await Promise.all([
      env.DB.prepare("SELECT id FROM trips WHERE start_date IN (?, ?)").bind(isoDay(0), isoDay(1)).all<{ id: string }>(),
      env.DB.prepare("SELECT id FROM trips WHERE end_date IN (?, ?)").bind(isoDay(-1), isoDay(-2)).all<{ id: string }>(),
    ]);
    const jobs = [
      ...starting.results.map((t) => ({ id: t.id, kind: "before" as const })),
      ...ended.results.map((t) => ({ id: t.id, kind: "after" as const })),
    ];
    await Promise.all(
      jobs.map(async ({ id, kind }) => {
        try {
          await env.TRIP_ROOM.get(env.TRIP_ROOM.idFromName(id)).snapshot(kind);
        } catch (e) {
          console.error(`snapshots: ${kind} for trip ${id} failed`, e);
        }
      }),
    );
  } catch (e) {
    console.error("snapshots: cron failed", e);
  }
}
