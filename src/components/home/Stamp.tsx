import type { CSSProperties } from "react";
import type { TripIndexRow } from "../../lib/db";
import { parseISODate } from "../../lib/dates";

// Passport stamp for a finished trip: decorative, behind the card's controls, inked in the trip's hue.
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A tilt from -14° to 10°, the same for a trip every time. */
export function stampAngle(id: string) {
  return -14 + (hash(id) % 2400) / 100;
}

function countryLabel(t: TripIndexRow): string {
  if (t.countryCode && regionNames) {
    try {
      const name = regionNames.of(t.countryCode.toUpperCase());
      if (name) return name;
    } catch {
      /* not a region code: use the destination */
    }
  }
  return t.destination || "";
}

export function PassportStamp({ trip }: { trip: TripIndexRow }) {
  const country = countryLabel(trip).toUpperCase();
  const label = country.length > 14 ? `${country.slice(0, 13)}…` : country;
  // Shrink and tighten long names so they stay inside the ring
  const labelSize = label.length <= 7 ? "text-[7px] tracking-widest sm:text-[8px]" : label.length <= 10 ? "text-[6px] tracking-wider sm:text-[7px]" : "text-[5.5px] tracking-wide sm:text-[6px]";
  const end = trip.endDate ? parseISODate(trip.endDate) : null;
  const when = end ? `${MONTHS[end.getUTCMonth()]} ${end.getUTCFullYear()}` : "";
  const ink = trip.hue != null ? `hsl(${trip.hue} 70% var(--ink-l, 40%))` : "var(--accent)";

  return (
    <div
      aria-hidden
      // Stands in for the "Done" pill on the card (tapping it opens the status menu)
      className="stamp-disc relative grid size-[66px] place-items-center rounded-full sm:size-[70px]"
      style={{ rotate: `${stampAngle(trip.id)}deg`, "--ink": ink } as CSSProperties}
    >
      <span className="stamp absolute inset-0 grid place-items-center rounded-full">
      <span className="absolute inset-0 rounded-full border-2 border-current" />
      <span className="absolute inset-1 rounded-full border border-dashed border-current" />
      <span className="flex flex-col items-center text-center leading-none font-semibold uppercase">
        {label && <span className={`${labelSize} max-w-[60px] whitespace-nowrap sm:max-w-[70px]`}>{label}</span>}
        <span className="mt-1 font-display text-[12px] font-bold whitespace-nowrap sm:text-[14px]">{when}</span>
        <span className="mt-1 text-[6px] tracking-widest sm:text-[7px]">✦ ATLAS ✦</span>
      </span>
      </span>
    </div>
  );
}
