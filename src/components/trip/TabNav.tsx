import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { PanelLeft } from "lucide-react";
import { OfflineMapButton } from "../OfflineMapButton";
import type { Tab } from "../Contents";
import type { TripState } from "../../lib/trips";
import { withTransition } from "../motion";

/** The tab row: contents (narrow screens), Itinerary / Reservations / Budget, offline map button. */
export function TabNav({
  state,
  tripId,
  tab,
  setTab,
  onOpenContents,
}: {
  state: TripState;
  tripId: string;
  tab: Tab;
  setTab: Dispatch<SetStateAction<Tab>>;
  onOpenContents: () => void;
}) {
  const tabs = [
    ["plan", "Itinerary"],
    ["bookings", `Reservations${state.reservations.length ? ` · ${state.reservations.length}` : ""}`],
    ["budget", "Budget"],
  ] as const;
  // One underline slides under the active tab: measured from the tab buttons, re-measured when the nav resizes
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const navRef = useRef<HTMLElement>(null);
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);
  const labelKey = tabs.map(([, label]) => label).join("|");
  useLayoutEffect(() => {
    const measure = () => {
      const el = tabRefs.current[tab];
      // Hidden behind the phone map: everything measures 0, so keep the last spot instead of sliding back from 0 later
      if (el && el.offsetWidth) setBar({ left: el.offsetLeft, width: el.offsetWidth });
    };
    measure();
    const nav = navRef.current;
    if (!nav) return;
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, labelKey]);
  return (
    <nav ref={navRef} className="relative flex items-stretch gap-5 pt-2.5 text-[15px] font-semibold max-sm:gap-4">
      <button onClick={onOpenContents} className="-ml-1 flex items-center pb-2 text-muted hover:text-fg lg:hidden" title="Contents" aria-label="Contents">
        <PanelLeft className="size-4" />
      </button>
      {tabs.map(([k, label]) => (
        <button
          key={k}
          ref={(el) => {
            tabRefs.current[k] = el;
          }}
          onClick={() => withTransition(() => setTab(k))}
          className={`shrink-0 border-b-2 border-transparent pb-1.5 whitespace-nowrap transition-colors ${tab === k ? "text-fg" : "text-muted hover:text-fg"}`}
        >
          {label}
        </button>
      ))}
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-0 h-0.5 rounded-full bg-accent transition-[left,width] duration-300 ease-out"
        style={bar ? { left: bar.left, width: bar.width } : { width: 0 }}
      />
      {/* Sits at the end of the tab row instead of taking its own line */}
      <div className="ml-auto flex shrink-0 items-center pb-2">
        <OfflineMapButton tripId={tripId} state={state} />
      </div>
    </nav>
  );
}
