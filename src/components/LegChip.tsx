import { useState } from "react";
import { BedDouble, Bike, Car, Footprints, Loader2, Plane, TrainFront } from "lucide-react";
import { formatDistance, formatDuration, MODES, transitIssue, type LegState, type TravelMode } from "../lib/routing";
import { NavLink } from "./NavLink";

export const MODE_ICON: Record<TravelMode | "flight", React.ReactNode> = {
  drive: <Car className="size-3.5" />,
  walk: <Footprints className="size-3.5" />,
  bike: <Bike className="size-3.5" />,
  transit: <TrainFront className="size-3.5" />,
  flight: <Plane className="size-3.5" />,
};
export const MODE_LABEL: Record<TravelMode, string> = { drive: "Drive", walk: "Walk", bike: "Bike", transit: "Transit" };

/** The travel row between two stops: "🚗 21 min · 8.7 km". Tap to change how you get there. */
/** "+30" / "−10" (a real minus sign). */
const bufferText = (b: number) => (b > 0 ? `+${b}` : `\u2212${-b}`);

export function LegChip({ mode, state, readOnly, onMode, from, to, label, buffer, onBuffer }: { mode: TravelMode; state?: LegState; readOnly?: boolean; onMode: (m: TravelMode) => void; from?: [number, number]; to?: [number, number]; /** "From Hotel X" / "To Hotel X" */ label?: string; /** Extra minutes added to the way here (traffic, parking…) */ buffer?: number; onBuffer?: (min: number | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const res = typeof state === "object" ? state : null;
  const shownMode = res?.mode ?? mode;

  let text: string;
  if (state === "loading" || state === undefined) text = "Finding route…";
  else if (state === "failed") text = !navigator.onLine ? "Route unavailable offline" : mode === "transit" ? "No transit data here" : "No route found";
  else if (res!.mode === "flight") text = `${formatDistance(res!.distance)} · too far to route`;
  else
    text = [(res!.estimated ? "≈ " : "") + formatDuration(Math.max(0, (res!.duration ?? 0) + (buffer ?? 0) * 60)) + (res!.rough ? " (rough estimate)" : ""), formatDistance(res!.distance), res!.mode === "transit" && res!.transfers ? `${res!.transfers} transfer${res!.transfers > 1 ? "s" : ""}` : ""]
      .filter(Boolean)
      .join(" · ");

  const steps = res?.steps?.filter((s) => s.mode !== "WALK" || s.minutes >= 2);

  return (
    // Always one line: the label and route text shrink with an ellipsis, Directions stays whole
    <div className="tp-drag-hide relative my-0.5 ml-9 flex min-w-0 items-center gap-x-2 text-[13px] whitespace-nowrap text-muted" onClick={(e) => e.stopPropagation()}>
      <button
        disabled={readOnly || shownMode === "flight"}
        onClick={() => setOpen((o) => !o)}
        className="flex min-w-0 items-center gap-1.5 rounded-full px-2 py-0.5 hover:bg-surface-2 hover:text-fg disabled:hover:bg-transparent"
        title={res?.rough ? `No timetable available here${transitIssue ? ` (${transitIssue})` : ""}: estimated from the road distance` : res?.estimated ? "Timed on the same weekday next week: timetables for your dates aren't published yet" : readOnly ? undefined : "Change how you get here"}
      >
        {label && (
          <span className="flex min-w-0 shrink items-center gap-1 font-semibold text-fg/80" title={label}>
            {/* Airport legs ("From Kansai (KIX)", "KIX to Hotel …") get a plane, hotel legs a bed */}
            {/\b[A-Z]{3}\b/.test(label) && !/^(From|To) (?!.*\([A-Z]{3}\))/.test(label) ? <Plane className="size-3.5" /> : <BedDouble className="size-3.5 shrink-0" />}
            <span className="min-w-0 truncate">{label}</span>
            <span className="shrink-0">·</span>
          </span>
        )}
        <span className="shrink-0 [&>svg]:size-3.5">{state === "loading" ? <Loader2 className="animate-spin" /> : MODE_ICON[shownMode]}</span>
        <span className="min-w-0 truncate" title={(res?.source === "navitime" ? "Train times: NAVITIME (average times)\n" : res?.mode === "transit" && !res.rough ? "Train times: Transitous\n" : "") + (steps?.length ? `${text}\n${steps.map((st) => (st.mode === "WALK" ? `walk ${st.minutes}m` : `${st.name ?? st.mode.toLowerCase()} ${st.minutes}m`)).join(" → ")}` : text)}>{text.replace(" (rough estimate)", " (rough)")}</span>
        {!!buffer && (
          <span className="shrink-0 rounded-full bg-accent/15 px-1.5 text-[12px] font-semibold text-accent" title={buffer > 0 ? `Includes a ${buffer} min buffer` : `${-buffer} min quicker than the route says`}>{buffer === 60 ? "+1h" : `${bufferText(buffer)}m`}</span>
        )}
      </button>
      {from && to && shownMode !== "flight" && (
        // from and to are [lng, lat]
        <NavLink from={[from[1], from[0]]} to={[to[1], to[0]]} mode={mode} className="shrink-0 text-muted/80 underline-offset-2 hover:text-fg hover:underline">
          Directions
        </NavLink>
      )}
      {res?.rough && transitIssue && !transitIssue.includes("Japan") && <span className="truncate text-[12px] text-danger/80" title={transitIssue}>{transitIssue}</span>}
      {open && (
        <div data-popover className="absolute top-full left-0 z-30 mt-1 flex flex-col gap-1 rounded-2xl border border-line bg-surface p-1 shadow-xl">
          <div className="flex gap-1">
            {MODES.map((m) => (
              <button
                key={m}
                onClick={() => (onMode(m), setOpen(false))}
                className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${m === mode ? "bg-accent text-on-accent" : "hover:bg-surface-2 hover:text-fg"}`}
              >
                {MODE_ICON[m]} {MODE_LABEL[m]}
              </button>
            ))}
          </div>
          {onBuffer && (
            <div className="flex max-w-[min(20rem,calc(100vw-3rem))] flex-wrap items-center gap-1 border-t border-line pt-1">
              <span className="px-1.5 text-[12px] font-semibold text-muted">Buffer</span>
              {[-15, -10, -5, 0, 5, 10, 15, 30, 45, 60].map((b) => (
                <button key={b} onClick={() => (onBuffer(b || undefined), setOpen(false))} className={`rounded-full px-2.5 py-1 ${(buffer ?? 0) === b ? "bg-accent text-on-accent" : "hover:bg-surface-2 hover:text-fg"}`}>
                  {b === 0 ? "None" : b === 60 ? "+1h" : bufferText(b)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
