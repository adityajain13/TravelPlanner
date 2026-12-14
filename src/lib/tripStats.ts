import { openTrip, readTrip, daySection, type TripState } from "./trips";
import { distanceKm } from "./geocode";
import { daysBetween } from "./dates";

export interface TripStats {
  /** Pinned stops on the trip's days (each stop once, lists of ideas left out). */
  places: number;
  /** Straight-line km from stop to stop, day after day, in plan order. */
  km: number;
}

/** Places and distance for one trip, from its days' main plans. */
export function tripStats(state: TripState): TripStats {
  const { startDate, endDate } = state.meta;
  let places = 0;
  let km = 0;
  let prev: [number, number] | null = null;
  for (const date of startDate && endDate ? daysBetween(startDate, endDate) : []) {
    const key = daySection(date);
    for (const it of state.items) {
      if (it.section !== key || it.lat == null || it.lng == null) continue;
      const at: [number, number] = [it.lng, it.lat];
      places++;
      if (prev) km += distanceKm(prev, at);
      prev = at;
    }
  }
  return { places, km: Math.round(km) };
}

/** Opens the trip from this device's copy and counts it (an empty trip if it was never opened here). */
export async function loadTripStats(id: string): Promise<TripStats> {
  const { doc, ready } = openTrip(id);
  await ready;
  return tripStats(readTrip(doc));
}
