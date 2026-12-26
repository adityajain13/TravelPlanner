import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type * as Y from "yjs";
import type { TripState } from "../lib/trips";
import { readSnapshots } from "../lib/snapshots";
import { HistoryLog } from "./HistoryLog";
import { Chips } from "./Pickers";
import { TimeLapse } from "./timelapse/TimeLapse";
import { GettingReady } from "./timelapse/GettingReady";

export type ChangesTab = "map" | "changes" | "log";

/** One screen for looking back on a trip: the time-lapse map, what changed from the plan, and every edit. */
export function ChangesScreen({ first, canLapse, tripId, doc, state, today, readOnly, myEmail, onClose }: { first: ChangesTab; canLapse: boolean; tripId: string; doc: Y.Doc; state: TripState; today: string; readOnly: boolean; myEmail?: string; onClose: () => void }) {
  const [tab, setTab] = useState<ChangesTab>(canLapse ? first : "log");
  // The screen shows first, then the trip is worked out: pressing Open answers at once
  const [begun, setBegun] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const r = requestAnimationFrame(() => (t = setTimeout(() => setBegun(true))));
    return () => {
      cancelAnimationFrame(r);
      clearTimeout(t);
    };
  }, []);
  // Once opened, the map stays loaded behind the other tabs
  const [lapse, setLapse] = useState(tab !== "log");
  if (tab !== "log" && !lapse) setLapse(true);

  // Escape closes the screen, unless a dialog is open over it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector('[role="dialog"][aria-modal="true"]') && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const tabs: { key: ChangesTab; label: string }[] = canLapse
    ? [{ key: "map", label: "Time-lapse" }, ...(readSnapshots(doc).before ? [{ key: "changes" as const, label: "What changed" }] : []), { key: "log", label: "Change log" }]
    : [];

  return createPortal(
    <div className="fixed inset-0 z-[90] flex flex-col bg-bg" role="dialog" aria-label={tab === "log" ? "Change log" : "Time-lapse"}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2.5 border-b border-line px-4 py-3">
        <button onClick={onClose} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full hover:bg-surface-2">
          <X className="size-5" />
        </button>
        <h2 className="min-w-0 flex-1 truncate font-display text-[19px] leading-tight">{state.meta.title || "Trip"}</h2>
        {tabs.length > 0 ? <Chips label="View" size="sm" className="max-sm:w-full" options={tabs} isOn={(k) => k === tab} onPick={setTab} /> : <span className="text-[13px] text-muted">Change log</span>}
      </header>
      <div className="relative min-h-0 flex-1">
        {lapse && (begun ? <TimeLapse tripId={tripId} doc={doc} today={today} readOnly={readOnly} view={tab} /> : tab === "map" && <GettingReady />)}
        {tab === "log" && begun && (
          <div className="absolute inset-0 overflow-y-auto">
            <HistoryLog doc={doc} state={state} readOnly={readOnly} myEmail={myEmail} />
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
