import { openTrip, readTrip, daySection } from "./trips";
import { daysBetween } from "./dates";

export interface TripPlace {
  name: string;
  lat: number;
  lng: number;
}

/** The pinned stops on a trip's days (idea lists left out), from this device's copy; none if it was never opened here. */
export async function loadTripPlaces(id: string): Promise<TripPlace[]> {
  const { doc, ready } = openTrip(id);
  await ready;
  const state = readTrip(doc);
  const { startDate, endDate } = state.meta;
  const days = new Set((startDate && endDate ? daysBetween(startDate, endDate) : []).map(daySection));
  return state.items.flatMap((it) => (days.has(it.section) && it.lat != null && it.lng != null ? [{ name: it.name, lat: it.lat, lng: it.lng }] : []));
}
