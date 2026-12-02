import { createContext, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { Reservation } from "../lib/trips";

/** "Got it" for a booking an email changed, from the day plan (null where the trip is read-only). */
export const GotItContext = createContext<((r: Reservation) => void) | null>(null);

const stop = (e: React.SyntheticEvent) => e.stopPropagation();

/**
 * The "Updated" pill on a booking an email changed. Tapping it lists the changes (old struck
 * through, new in full) with a "Got it" that clears the mark. Nothing shows once cleared.
 * Spans, not buttons: it sits inside the booking's own button.
 */
export function UpdatedPill({ r, onGotIt, className = "" }: { r: Reservation; onGotIt?: (r: Reservation) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!r.changedAt || !r.lastChanges?.length) return null;
  return (
    <span className={`relative inline-flex align-middle ${className}`} onClick={stop}>
      <span
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={(e) => {
          stop(e);
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((o) => !o);
          }
        }}
        className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-on-accent"
      >
        <RefreshCw className="size-3" />
        Updated
      </span>
      {open && (
        <span className="absolute top-full left-0 z-30 mt-1.5 block w-64 max-w-[80vw] rounded-xl border border-line bg-surface p-3 text-left text-[13px] font-normal shadow-lg" onClick={stop}>
          {r.lastChanges.map((c, i) => (
            <span key={i} className="block py-0.5">
              <span className="text-muted">{c.label}</span>{" "}
              <span className="text-muted line-through">{c.from || "—"}</span>{" "}
              <span className="text-muted">→</span>{" "}
              <span className="text-fg">{c.to || "—"}</span>
            </span>
          ))}
          {onGotIt && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                stop(e);
                setOpen(false);
                onGotIt(r);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setOpen(false);
                  onGotIt(r);
                }
              }}
              className="mt-2 inline-flex cursor-pointer rounded-full bg-accent px-3 py-1 text-[12px] font-semibold text-on-accent"
            >
              Got it
            </span>
          )}
        </span>
      )}
    </span>
  );
}
