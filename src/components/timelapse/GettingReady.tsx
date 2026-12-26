import type { ReactNode } from "react";

/** What the time-lapse shows from the moment it opens until the map is in. */
export function GettingReady({ pct = 0, children }: { pct?: number; children?: ReactNode }) {
  return (
    <div className="absolute inset-0 grid place-items-center bg-bg" role="status">
      <div className="w-56 text-center">
        <p className="text-[15px] font-semibold">Getting your trip ready</p>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-2">
          <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-2 text-[13px] text-muted tabular-nums">Loading the map · {pct}%</p>
        {children}
      </div>
    </div>
  );
}
