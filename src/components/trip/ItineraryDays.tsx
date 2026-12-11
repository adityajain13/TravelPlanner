import { startTransition, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { todayISO } from "../../lib/dates";
import { DndContext, DragOverlay, closestCorners, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { ItemCardDragPreview } from "../ItemCard";
import { ORPHAN } from "../../lib/itinerary";
import { sectionLabels } from "../../lib/itinerary";
import { placeChips } from "../../lib/dayChips";
import { ME, moveItem, type Item } from "../../lib/trips";
import { ItinerarySection } from "./ItinerarySection";
import type { PlanContext } from "./types";

type Sensors = Parameters<typeof DndContext>[0]["sensors"];

/** Drop target prefix of a booking: `after:<section key>:<booking id>` (see BookingRows in Section.tsx). */
const AFTER = "after:";

/** The days and lists, drag-and-drop between them, and the card that follows the pointer. */
export function ItineraryDays({
  c,
  sensors,
  dragging,
  setDragging,
  only,
}: {
  c: PlanContext;
  /** PROTOTYPE (proto/trip-focus): render just this day or list */
  only?: string;
  sensors: Sensors;
  dragging: Item | null;
  setDragging: Dispatch<SetStateAction<Item | null>>;
}) {
  const { doc, state, view, timed, readOnly, viewing, chipsByDay } = c;
  const sectionOf = (itemId: string) => view.sections.find((s) => s.items.some((i) => i.id === itemId));

  // First paint: only the days you land on (today mid-trip, else the first ones) get their stops; the rest
  // paint as headers with room for them and fill in once the browser is idle, so the trip opens without
  // building every card of every day first
  const [full, setFull] = useState(false);
  useEffect(() => {
    const run = () => startTransition(() => setFull(true));
    if (window.requestIdleCallback) {
      const id = window.requestIdleCallback(run, { timeout: 600 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(run, 200);
    return () => clearTimeout(id);
  }, []);
  const at = Math.max(0, timed.sections.findIndex((s) => s.key === `day:${todayISO()}`));
  const eager = (si: number) => full || si === at || si === at + 1;

  // While a stop is dragged, the route rows and "+" buttons between cards stay put while the cards
  // slide, so they'd sit on top of them: hide them (keeping their space) until the drop
  const dragMode = (on: boolean) => {
    if (on) document.documentElement.dataset.dragging = "1";
    else delete document.documentElement.dataset.dragging;
  };

  function onDragStart(e: DragStartEvent) {
    dragMode(true);
    setDragging(state.items.find((i) => i.id === e.active.id) ?? null);
  }

  function onDragEnd(e: DragEndEvent) {
    dragMode(false);
    setDragging(null);
    const activeId = String(e.active.id);
    const overId = e.over ? String(e.over.id) : null;
    if (!overId) return;
    if (overId.startsWith(AFTER)) {
      // Under a booking: the stop lands right after it (anchored to it, so it waits for it to end)
      const rest = overId.slice(AFTER.length).replace(/\|\d+$/, "");
      const cut = rest.lastIndexOf(":"); // section keys have colons; the booking id doesn't
      const sec = timed.sections.find((s) => s.key === rest.slice(0, cut));
      const resId = rest.slice(cut + 1);
      if (!sec || sec.key === ORPHAN) return;
      const chips = (sec.date && chipsByDay.get(sec.date)) || [];
      const chip = chips.find((ch) => ch.r.id === resId);
      // The booking sits before stop `slot`, as the list places it
      const slot = chip ? [...placeChips(chips, sec.items)].find(([, list]) => list.includes(chip))?.[0] : undefined;
      if (slot == null) return;
      // moveItem counts without the moved item: one fewer when it sits above the slot in this section
      const from = sec.items.findIndex((i) => i.id === activeId);
      moveItem(doc, activeId, sec.writeKey ?? sec.key, slot - (from >= 0 && from < slot ? 1 : 0), ME, { afterRes: resId });
      return;
    }
    if (overId === activeId) return;
    const target = view.sections.find((s) => s.key === overId) ?? sectionOf(overId);
    if (!target || target.key === ORPHAN) return;
    const overIdx = target.items.findIndex((i) => i.id === overId);
    // Dropped on the section itself → end; on an item → that item's slot
    const index = overIdx === -1 ? target.items.filter((i) => i.id !== activeId).length : overIdx;
    // Dropped anywhere else: it no longer waits for a booking
    const wasAnchored = state.items.find((i) => i.id === activeId)?.afterRes;
    moveItem(doc, activeId, target.writeKey ?? target.key, index, ME, wasAnchored ? { afterRes: undefined } : {});
  }

  return (
    <DndContext sensors={readOnly ? [] : sensors} collisionDetection={closestCorners} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => (dragMode(false), setDragging(null))}>
      {timed.sections.map((s, si) => (only && s.key !== only ? null : <ItinerarySection key={s.key} c={c} s={s} si={only ? si + 1 : si} deferred={!only && !eager(si)} />))}
      <DragOverlay>
        {dragging && (
          <ItemCardDragPreview
            item={dragging}
            color={sectionOf(dragging.id)?.color ?? "#888"}
            number={(() => {
              const sec = sectionOf(dragging.id);
              return sec ? sectionLabels(state, sec, state.meta.travelers ?? [], viewing).get(dragging.id) : undefined;
            })()}
            currency={state.meta.currency ?? "CAD"}
          />
        )}
      </DragOverlay>
    </DndContext>
  );
}
