import { Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import { PanelLeft } from "lucide-react";
import type { DayFrame, ItineraryData, PlanSection, TripView, TripPin } from "./types";
import type { Item } from "../../lib/trips";
import type { Theme } from "../../lib/theme";
import type { WalkArea } from "../../hooks/useWalkAreas";
// MapLibre is the heaviest dependency. Desktop shows the map beside the plan, so fetch it right away,
// in parallel with the trip's data. A phone shows the plan first and the map behind a button: fetch it
// once the page is idle, and only start it the first time the map is opened.
const isPhone = () => window.matchMedia("(max-width: 767px)").matches;
let tripMapChunk: Promise<typeof import("../TripMap")> | null = null;
const loadTripMap = () => (tripMapChunk ??= import("../TripMap"));
if (!isPhone()) loadTripMap();
else (window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 2000)))(() => void loadTripMap(), { timeout: 4000 });
const TripMap = lazy(() => loadTripMap().then((m) => ({ default: m.TripMap })));

/** The map side: the hide / show itinerary button and the map itself. Overlays go in as children. */
export function MapPane({
  planHidden,
  togglePlan,
  mobileView,
  view,
  flights,
  routes,
  flightPaths,
  selectedId,
  onSelect,
  theme,
  tripId,
  focus,
  dayFrame,
  near,
  openItem,
  openSection,
  panelInset,
  pinClick,
  mapPicked,
  walkAreas,
  onHold,
  held,
  children,
}: {
  planHidden: boolean;
  togglePlan: (hidden: boolean) => void;
  mobileView: "plan" | "map";
  view: TripView;
  flights: ItineraryData["flights"];
  routes: ItineraryData["routes"];
  flightPaths: "show" | "hide";
  selectedId: string | null;
  onSelect: (itemId: string) => void;
  theme: Theme;
  tripId: string | undefined;
  focus: string | null;
  dayFrame: DayFrame | null;
  near: [number, number] | undefined;
  openItem: Item | undefined;
  openSection: PlanSection | undefined;
  panelInset: TripPin | null;
  pinClick: "focus" | "card";
  mapPicked: string | null;
  walkAreas: WalkArea[];
  onHold?: (at: [number, number], zoom: number) => void;
  held?: [number, number] | null;
  children?: ReactNode;
}) {
  // Phones: build the map in the background once the plan has settled (hidden, but full size so
  // MapLibre can lay out and fetch tiles), so tapping Map only reveals it. Opening it sooner mounts it right away.
  const [shown, setShown] = useState(() => !isPhone() || mobileView !== "plan");
  useEffect(() => {
    if (mobileView !== "plan") setShown(true);
  }, [mobileView]);
  useEffect(() => {
    if (shown) return;
    const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 200));
    let cancelIdle = () => {};
    const t = setTimeout(() => {
      const h = idle(() => setShown(true), { timeout: 3000 });
      cancelIdle = () => (window.cancelIdleCallback ?? clearTimeout)(h as number);
    }, 1500);
    return () => {
      clearTimeout(t);
      cancelIdle();
    };
  }, [shown]);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const on = () => !mq.matches && setShown(true);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return (
    <main
      className={`relative min-h-0 flex-1 ${
        mobileView !== "plan"
          ? ""
          : shown
            ? "max-md:pointer-events-none max-md:invisible max-md:fixed max-md:inset-0 max-md:-z-10"
            : "max-md:hidden"
      }`}
      aria-hidden={mobileView === "plan" && isPhone() ? true : undefined}
      // Phones: the map grows out of the floating Map button (same name as the button, only one of them named at a time)
      style={{ viewTransitionName: mobileView === "plan" ? undefined : "map-switch" }}
    >
      {/* Hide / show the itinerary (desktop) for a full-width map */}
      <button
        onClick={() => togglePlan(!planHidden)}
        className="absolute top-3 left-3 z-30 flex h-9 items-center gap-2 rounded-full border border-line bg-surface/90 px-3 text-[13px] font-semibold text-muted shadow-lg backdrop-blur hover:text-fg max-md:hidden"
        title={planHidden ? "Show itinerary" : "Hide itinerary (full map)"}
        aria-label={planHidden ? "Show itinerary" : "Hide itinerary"}
      >
        <PanelLeft className="size-4" />
        {planHidden && <span>Itinerary</span>}
      </button>
      <Suspense fallback={<div className="h-full w-full bg-surface-2" />}>
        {shown && <TripMap
          pins={flights.pins.length ? [...view.pins, ...flights.pins] : view.pins}
          routes={flights.arcs.length && flightPaths !== "hide" ? [...flights.arcs, ...routes] : routes}
          selectedId={selectedId}
          onSelect={onSelect}
          theme={theme}
          fitKey={`${tripId}:${focus ?? "all"}`}
          frameAll={!!focus}
          frame={dayFrame}
          fallbackCenter={near}
          inset={openItem ? (panelInset ?? { top: 0, bottom: 0 }) : null}
          focusColor={openSection?.color}
          // Settings → "Just open the card": a pin clicked on the map doesn't move the map
          holdView={pinClick === "card" && !!selectedId && mapPicked === selectedId}
          walkAreas={walkAreas}
          onHold={onHold}
          held={held}
        />}
      </Suspense>
      {children}
    </main>
  );
}
