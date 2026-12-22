import { useEffect } from "react";
import type { useItinerary } from "../hooks/useItinerary";
import { walletSummary } from "../lib/budget";
import { chipPin, dayChips, hhmm, toMin, type DayChip } from "../lib/dayChips";
import { addDays, todayISO } from "../lib/dates";
import { sectionLabels } from "../lib/itinerary";
import { isNativeApp, pushReminders, pushWidgetData, type Reminder, type WidgetData, type WidgetEntry } from "../lib/native";
import type { LegState } from "../lib/routing";
import type { TripState } from "../lib/trips";

type Itin = ReturnType<typeof useItinerary>;

interface Args {
  tripId?: string;
  state: TripState | null | undefined;
  timed: Itin["timed"] | undefined;
  legsBySection: Itin["legsBySection"] | undefined;
  convert: (amount: number, from: string) => number | null;
}

const minutes = (t?: string) => {
  const h = hhmm(t);
  return h ? toMin(h) : undefined;
};

/** A day's stops and bookings in one list: by start time, an untimed entry takes the nearest earlier one's time (stops first on ties). */
function planFor(state: TripState, timed: Itin["timed"] | undefined, d: string) {
  const s = timed?.sections.find((x) => x.kind === "day" && x.date === d);
  const labels = s ? sectionLabels(state, s, state.meta.travelers ?? []) : new Map<string, string>();
  const stops: WidgetEntry[] = (s?.items ?? [])
    .filter((it) => it.kind === "place" && !it.rideKind && !it.waypoint)
    .map((it) => ({ id: it.id, kind: "stop", number: labels.get(it.id), name: it.name, start: it.startTime, end: it.endTime, lat: it.lat, lng: it.lng, placeId: it.googlePlaceId }));
  const chips: DayChip[] = dayChips(state.reservations, d);
  const bookings: WidgetEntry[] = chips.map((c) => {
    const pin = chipPin(c);
    return { id: `res:${c.r.id}`, kind: "booking", number: labels.get(pin?.id ?? ""), name: c.r.title, sub: c.verb, start: c.clock, lat: pin?.lat, lng: pin?.lng };
  });
  const withKeys = (list: WidgetEntry[]) => {
    let last = -1;
    return list.map((e) => {
      const m = minutes(e.start);
      if (m != null) last = m;
      return { e, k: last };
    });
  };
  const entries = [...withKeys(stops), ...withKeys(bookings)].sort((a, b) => a.k - b.k).map((x) => x.e);
  return { s, chips, entries };
}

/** Minutes the trip's leg into a booking takes, from the routed leg (null when not routed yet). */
function travelMinutes(legs: ReadonlyMap<string, { state?: LegState }> | undefined, id: string): number | undefined {
  for (const [toId, leg] of legs ?? []) {
    if (!(toId === id || toId.startsWith(`${id}:`) || toId.startsWith(`${id}#`))) continue;
    const st = leg.state;
    if (st && typeof st === "object" && typeof st.duration === "number") return st.duration / 60;
  }
  return undefined;
}

/** Reminders for a day's bookings: a heads-up before each timed one, and a leave-by time when the way there is routed. */
function remindersFor(d: string, plan: ReturnType<typeof planFor>, legsBySection: Itin["legsBySection"] | undefined, url: string, now: number): Reminder[] {
  const legs = plan.s ? legsBySection?.get(plan.s.writeKey ?? plan.s.key) : undefined;
  const out: Reminder[] = [];
  for (const c of plan.chips) {
    const clock = hhmm(c.clock);
    if (!clock) continue;
    const start = new Date(`${d}T${clock}:00`).getTime();
    const flight = c.r.type === "flight";
    const lead = flight ? 180 : 30;
    const travel = flight ? undefined : travelMinutes(legs, `res:${c.r.id}`);
    out.push({
      id: `${c.r.id}:${d}:soon`,
      at: start - lead * 60000,
      title: `${c.verb ? `${c.verb} · ` : ""}${c.r.title}`,
      body: `At ${clock}${travel ? ` · about ${Math.round(travel)} min away` : ""}`,
      url,
    });
    if (travel != null)
      out.push({
        id: `${c.r.id}:${d}:leave`,
        at: start - (travel + 10) * 60000,
        title: "Time to head out",
        body: `${c.r.title} at ${clock} · ${Math.round(travel)} min to get there`,
        url,
      });
  }
  return out.filter((r) => r.at > now);
}

/**
 * Inside the Android app: keeps the home-screen widget and the trip's reminders up to date with
 * today's and tomorrow's plan. Does nothing on the web.
 */
export function useNativeBridge({ tripId, state, timed, legsBySection, convert }: Args) {
  useEffect(() => {
    if (!isNativeApp() || !state || !tripId) return;
    const today = todayISO();
    const tomorrow = addDays(today, 1);
    // Only a trip that is on now or starts within two days
    if (!(state.meta.startDate <= addDays(today, 2) && state.meta.endDate >= today)) return;
    const url = location.origin + location.pathname;
    const reminderUrl = `${url}?from=reminder`; // tapping a reminder opens the trip (see openAtHome in lib/native.ts)
    const snapshot = () => {
      const now = Date.now();
      const t = planFor(state, timed, today);
      const m = planFor(state, timed, tomorrow);
      const data: WidgetData = {
        v: 1,
        tripId,
        title: state.meta.title,
        url,
        date: today,
        currency: state.meta.currency ?? "CAD",
        updatedAt: now,
        today: t.entries,
        tomorrow: m.entries,
        cards: walletSummary(state, convert).map((w) => ({ id: w.id, name: w.name, owner: w.owner, currency: w.currency, balance: w.balance, loaded: w.loaded, spent: w.spent })),
      };
      const reminders = [...remindersFor(today, t, legsBySection, reminderUrl, now), ...remindersFor(tomorrow, m, legsBySection, reminderUrl, now)];
      return { data, reminders };
    };
    const push = () => {
      const { data, reminders } = snapshot();
      pushWidgetData(data);
      pushReminders(reminders);
    };
    const timer = setTimeout(push, 1500);
    // Leaving the app: write what's on screen now, don't wait for the debounce
    const onHide = () => {
      if (document.visibilityState !== "hidden") return;
      clearTimeout(timer);
      push();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [state, timed, tripId, legsBySection]);
}
