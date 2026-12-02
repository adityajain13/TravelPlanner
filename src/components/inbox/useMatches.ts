import { useEffect, useRef, useState } from "react";
import { bookingToReservation, changesBetween, matchExisting, type InboxItem } from "../../lib/inbox";
import type { Reservation, TripState } from "../../lib/trips";
import { travelersOf } from "../../lib/budget";
import type { CardView } from "./InboxCard";

export type Incoming = Omit<Reservation, "id" | "createdAt">;

/**
 * Each pending email against the trip's bookings: the booking it is about (if any), and for a
 * change, the new details (looked up once per row, as the map is) and what differs.
 */
export function useMatches(items: InboxItem[], state: TripState) {
  const [incoming, setIncoming] = useState<Record<string, Incoming>>({});
  const asked = useRef(new Set<string>());
  const center = state.meta.center;

  const found = new Map<string, Reservation>();
  const people = travelersOf(state);
  for (const it of items) {
    const r = matchExisting(it.booking, state.reservations, people, state.meta.travelerAliases ?? {});
    if (r) found.set(it.id, r);
  }

  // Runs after each render; a row is looked up once, and only if it may change a booking on the trip
  useEffect(() => {
    for (const it of items) {
      if (!found.has(it.id) || it.booking.change === "cancel" || asked.current.has(it.id)) continue;
      asked.current.add(it.id);
      bookingToReservation(it.booking, center).then(
        (r) => setIncoming((m) => ({ ...m, [it.id]: r })),
        () => undefined,
      );
    }
  });

  return (it: InboxItem): { view: CardView; incoming?: Incoming } => {
    const existing = found.get(it.id);
    if (!existing) return { view: { kind: it.booking.change === "cancel" ? "orphan-cancel" : "new" } };
    if (it.booking.change === "cancel") return { view: { kind: "cancel", existing } };
    const next = incoming[it.id];
    if (!next) return { view: { kind: "update", existing } };
    const changes = changesBetween(existing, next);
    return { view: changes.length ? { kind: "update", existing, changes } : { kind: "nochange", existing }, incoming: next };
  };
}
