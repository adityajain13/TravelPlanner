import type { SnapItem, TripSnapshot } from "../../lib/snapshots";
import { distanceKm } from "../../lib/geocode";
import { isHome } from "../../lib/sights";
import { dayColor } from "../../lib/colors";
import type { Story } from "./story";

/** One pin of the replay, in the order you went. */
export interface LapseStop {
  id: string;
  name: string;
  lng: number;
  lat: number;
  date: string;
  color: string;
  /** A sight gets a full pin, its name and a moment on screen. Food, shops and stations are small quick dots. */
  sight: boolean;
  /** What the camera frames from here on: a part of the day's stops. Unset: it stays where it was. */
  frame?: number;
  how?: Story["days"][number]["stops"][number]["how"];
  from?: string;
}

/** Every pinned stop of the trip's days in order. Homes are left out: a replay is something you show people. */
export function lapseStops(trip: TripSnapshot, story: Story, colors?: Record<string, string>): LapseStop[] {
  const told = new Map(story.days.flatMap((d) => d.stops).map((s) => [s.item.id, s]));
  const dates = story.days.map((d) => d.date);
  const start = trip.startDate ? Date.parse(trip.startDate) : NaN;
  const byDay = new Map<string, SnapItem[]>();
  for (const i of trip.items) {
    if (!i.section.startsWith("day:") || i.kind !== "place" || i.lat == null || i.lng == null || isHome(i.name, i.category)) continue;
    const d = i.section.slice(4);
    byDay.set(d, [...(byDay.get(d) ?? []), i]);
  }
  const out: LapseStop[] = [];
  for (const date of dates) {
    const n = Number.isNaN(start) ? dates.indexOf(date) : Math.round((Date.parse(date) - start) / 86_400_000);
    for (const i of (byDay.get(date) ?? []).sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))) {
      const s = told.get(i.id);
      const prev = out[out.length - 1];
      // The same spot twice in a row (left the hotel, came back) is one pin
      if (!s && prev && prev.date === date && distanceKm([prev.lng, prev.lat], [i.lng!, i.lat!]) < 0.05) continue;
      out.push({ id: i.id, name: i.name, lng: i.lng!, lat: i.lat!, date, color: dayColor(Math.max(0, n), date, colors), sight: !!s, how: s?.how, from: s?.from });
    }
  }
  setFrames(out);
  return out;
}

/** Stops further apart than this get a camera move of their own (Osaka in the morning, Hiroshima by noon). */
const APART_KM = 12;

/** Splits each day into areas and numbers the ones worth looking at: those with a sight, or a whole day without any. */
function setFrames(stops: LapseStop[]) {
  let area: LapseStop[] = [];
  let frame = 0;
  const close = () => {
    if (area.some((s) => s.sight)) {
      frame++;
      for (const s of area) s.frame = frame;
    }
    area = [];
  };
  for (const s of stops) {
    const prev = area[area.length - 1];
    if (prev && (prev.date !== s.date || distanceKm([prev.lng, prev.lat], [s.lng, s.lat]) > APART_KM)) close();
    area.push(s);
  }
  close();
  for (const date of new Set(stops.map((s) => s.date))) {
    const day = stops.filter((s) => s.date === date);
    if (day.some((s) => s.sight)) continue;
    frame++;
    for (const s of day) s.frame = frame;
  }
}

const SIGHT_MS = 1100;
/** Extra time after the first stop of a new area, while the camera moves there. */
const MOVE_MS = 1000;

/** How long to wait before stop `n` (0-based) lands, or before pulling back over the whole trip when it's one past the last. A day's small dots together never take more than a second. */
export function waitBefore(stops: LapseStop[], n: number): number {
  const prev = stops[n - 1];
  if (!prev) return 800;
  const small = stops.filter((x) => x.date === prev.date && !x.sight).length;
  // A sight stays up long enough to read its name, whatever comes next
  return (prev.sight ? SIGHT_MS : Math.min(150, 1000 / Math.max(1, small))) + (prev.frame && stops[n - 2]?.frame !== prev.frame ? MOVE_MS : 0);
}
