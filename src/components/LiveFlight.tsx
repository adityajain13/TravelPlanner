import type { Reservation } from "../lib/trips";
import { liveView, type LiveTone } from "../lib/flightStatus";

const TONE: Record<LiveTone, string> = { warn: "text-[#f0b429]", danger: "text-danger", muted: "text-muted" };

/** A flight's live status as one compact line: the status tag, then terminal, gate or belt. Nothing when there's no live data. */
export function LiveLine({ r, className = "" }: { r: Reservation; className?: string }) {
  const v = liveView(r);
  if (!v) return null;
  return (
    <span className={`block truncate ${className}`}>
      {v.tag && <span className={`font-semibold ${TONE[v.tag.tone]}`}>{v.tag.text}</span>}
      {v.tag && v.facts.length > 0 && <span className="text-muted"> · </span>}
      {v.facts.length > 0 && <span className="text-muted">{v.facts.join(" · ")}</span>}
    </span>
  );
}

/** Just the status tag (Delayed · 11:05, Cancelled…), for the small day-plan pills. */
export function LiveTag({ r }: { r: Reservation }) {
  const t = liveView(r)?.tag;
  return t ? <span className={`font-semibold ${TONE[t.tone]}`}> · {t.text}</span> : null;
}
