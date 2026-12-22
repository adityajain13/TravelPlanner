import { openTrip, readTrip, daySection } from "./trips";
import { daysBetween } from "./dates";
import { isSight } from "./sights";

export interface TripPlace {
  name: string;
  lat: number;
  lng: number;
}

/** A stop as the server sends it (GET /api/visited/cities → stops). */
export interface ServerStop extends TripPlace {
  type?: string;
  group?: string;
  priced?: boolean;
}
export const sightsOf = (stops: ServerStop[]): TripPlace[] => stops.filter((s) => s.name && isSight(s)).map(({ name, lat, lng }) => ({ name, lat, lng }));

/**
 * The places a trip went to: pinned stops on its days (idea lists left out) that are worth listing, so no shops,
 * restaurants, hotels or stations (see sights.ts). From this device's copy; none if it was never opened here.
 */
export async function loadTripPlaces(id: string): Promise<TripPlace[]> {
  const { doc, ready } = openTrip(id);
  await ready;
  const state = readTrip(doc);
  const { startDate, endDate } = state.meta;
  const days = new Set((startDate && endDate ? daysBetween(startDate, endDate) : []).map(daySection));
  return state.items.flatMap((it) => {
    if (it.kind !== "place" || it.waypoint || it.restAt || !days.has(it.section) || it.lat == null || it.lng == null) return [];
    const group = (it as { groupOverride?: string }).groupOverride;
    return isSight({ name: it.name, type: it.category, priced: !!it.google?.priceLevel, group }) ? [{ name: it.name, lat: it.lat, lng: it.lng }] : [];
  });
}
