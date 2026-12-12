import type { Dispatch, SetStateAction } from "react";
import { List, Map as MapIcon } from "lucide-react";
import { withTransition } from "../motion";

/** Phones: a floating button that flips between the plan and the map. */
export function MobileViewSwitch({ mobileView, setMobileView }: { mobileView: "plan" | "map"; setMobileView: Dispatch<SetStateAction<"plan" | "map">> }) {
  return (
    <button
      onClick={() => {
        // Tells the CSS which way it's going: only the map grows/shrinks, never the button's own picture
        document.documentElement.dataset.vt = mobileView === "plan" ? "to-map" : "to-plan";
        withTransition(() => setMobileView((v) => (v === "plan" ? "map" : "plan")));
      }}
      // Named only while it is the button on screen: the map takes the name when it opens, so the two never clash
      style={{ viewTransitionName: mobileView === "plan" ? "map-switch" : undefined }}
      className="fixed bottom-[max(env(safe-area-inset-bottom),1.25rem)] left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full bg-fg px-5 py-3 text-sm font-semibold text-bg shadow-2xl md:hidden"
    >
      {mobileView === "plan" ? (
        <>
          <MapIcon className="size-4" /> Map
        </>
      ) : (
        <>
          <List className="size-4" /> Plan
        </>
      )}
    </button>
  );
}
