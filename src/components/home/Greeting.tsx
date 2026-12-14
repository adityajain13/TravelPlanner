import type { TripIndexRow } from "../../lib/db";
import { countryFromTimeZone, greeting } from "../../lib/greeting";
import { tripPhase } from "./Countdown";

/** "Konnichiwa, Aditya · hello", above the trips heading. */
export function Greeting({ trips, today }: { trips: TripIndexRow[]; today: string }) {
  const mine = trips.filter((t) => !t.owner && !t.shareToken).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const name = mine.find((t) => t.me)?.me;
  const live = trips.find((t) => tripPhase(t, today).kind === "live");
  let tz: string | undefined;
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    tz = undefined;
  }
  const g = greeting(live?.countryCode ?? countryFromTimeZone(tz), new Date().getHours(), name);
  return (
    <p className="mb-2 text-sm font-semibold text-muted sm:text-base">
      <span className="text-fg">{g.text}</span>
      {g.meaning && <span> · {g.meaning}</span>}
    </p>
  );
}
