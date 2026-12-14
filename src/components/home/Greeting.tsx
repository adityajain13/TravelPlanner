import type { TripIndexRow } from "../../lib/db";
import { countryFromTimeZone, greeting } from "../../lib/greeting";
import { tripPhase } from "./Countdown";

const GENERIC_NAMES = new Set(["me", "you", "myself", "i", "self", "traveller", "traveler"]);

/** Where to greet you from: the trip you're on now, otherwise this device's time zone (zone kept for regions like Hawaii). */
export function greetingPlace(trips: TripIndexRow[], today: string): { cc?: string; zone?: string } {
  const live = trips.find((t) => tripPhase(t, today).kind === "live");
  if (live?.countryCode) return { cc: live.countryCode };
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { cc: countryFromTimeZone(zone), zone };
  } catch {
    return {};
  }
}

/** "Konnichiwa, Aditya · hello", above the trips heading. */
export function Greeting({ trips, today }: { trips: TripIndexRow[]; today: string }) {
  const mine = trips.filter((t) => !t.owner && !t.shareToken).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  // "Me" and other generic labels aren't names: take the first real one, or greet without a name
  const name = mine.map((t) => t.me?.trim()).find((n) => !!n && !GENERIC_NAMES.has(n.toLowerCase()));
  const at = greetingPlace(trips, today);
  const g = greeting(at.cc, new Date().getHours(), name, at.zone);
  return (
    <p className="mb-2 text-sm font-semibold text-muted sm:text-base">
      <span className="text-fg">{g.text}</span>
      {g.meaning && <span> · {g.meaning}</span>}
    </p>
  );
}
