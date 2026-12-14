import { Hourglass } from "lucide-react";
import type { TripIndexRow } from "../../lib/db";
import { daysBetween, parseISODate } from "../../lib/dates";
import { statusOf } from "../../lib/tripStatus";

export type Phase = { kind: "live"; day: number; of: number } | { kind: "upcoming"; days: number } | { kind: "none" };

const DAY = 86_400_000;
const diffDays = (from: string, to: string) => Math.round((parseISODate(to).getTime() - parseISODate(from).getTime()) / DAY);

/** Where a trip is in time: live (today is inside its dates), upcoming, or nothing (done, undated or past). */
export function tripPhase(t: TripIndexRow, today: string): Phase {
  if (statusOf(t.status, t.endDate, today) === "done" || !t.startDate) return { kind: "none" };
  if (today < t.startDate) return { kind: "upcoming", days: diffDays(today, t.startDate) };
  if (t.endDate && today <= t.endDate) {
    return { kind: "live", day: diffDays(t.startDate, today) + 1, of: daysBetween(t.startDate, t.endDate).length };
  }
  return { kind: "none" };
}

function upcomingText(n: number) {
  if (n === 1) return "Tomorrow";
  if (n <= 60) return `In ${n} days`;
  return `In ${Math.round(n / 30.4)} months`;
}

/** The countdown or live "Day X of Y" for a card's meta line. Nothing for done trips. */
export function PhaseBadge({ phase }: { phase: Phase }) {
  if (phase.kind === "upcoming") {
    return (
      <span className="flex items-center gap-1.5">
        <Hourglass className="size-3.5" />
        {upcomingText(phase.days)}
      </span>
    );
  }
  if (phase.kind === "live") {
    return (
      <span className="flex items-center gap-1.5 font-semibold text-accent">
        <span className="relative inline-flex size-2">
          <span className="absolute inset-0 animate-ping rounded-full bg-accent opacity-75 motion-reduce:animate-none" />
          <span className="relative inline-flex size-2 rounded-full bg-accent" />
        </span>
        Day {phase.day} of {phase.of}
      </span>
    );
  }
  return null;
}
