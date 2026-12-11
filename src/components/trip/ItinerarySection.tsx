import type * as Y from "yjs";
import { AddSection } from "../AddSection";
import { askConfirm } from "../ConfirmDialog";
import { Section } from "../Section";
import { dayChips } from "../../lib/dayChips";
import { receiptsLabel } from "./receiptsLabel";
import { addPlace, addSection, changeItem, setLegBuffer, setLegMode, setCollapsed, setMetaEntry } from "../../lib/itemActions";
import { addItem, moveItems, patchReservation, removeItem, removeList, renameList, updateItem } from "../../lib/trips";
import { GotItContext } from "../ChangedBooking";
import { dayProps } from "./dayProps";
import type { PlanContext, PlanSection } from "./types";

const NO_CHIPS: ReturnType<typeof dayChips> = [];

/** One day or list in the itinerary: the "+" add rows around it and the section itself. */
export function ItinerarySection({ c, s, si, deferred }: { c: PlanContext; s: PlanSection; si: number; deferred?: boolean }) {
  const {
    doc,
    state,
    view,
    readOnly,
    focus,
    selectedId,
    near,
    chipsByDay,
    chipStyle,
    checked,
    onCheck,
    targets,
    writeOf,
    sectionsOf,
    toggleSection,
    legsBySection,
    revealAdded,
    setFocus,
    setSelectedId,
    setReceiptFor,
    setEditingRes,
    setCostFor,
    walkOn,
    toggleWalk,
    viewing,
    setViewing,
  } = c;
  return (
    <>
      {si === 0 && s.kind !== "list" && !readOnly && <AddSection onAdd={(t) => addSection(doc, t)} />}
      <GotItContext.Provider value={readOnly ? null : (r) => patchReservation(doc, r.id, { changedAt: undefined, lastChanges: undefined })}>
      <Section
        deferred={deferred}
        info={s}
        focused={focus === s.key}
        selectedId={selectedId}
        near={near}
        readOnly={readOnly}
        currency={state.meta.currency ?? "CAD"}
        searchContext={state.meta.destination}
        countryCode={state.meta.countryCode}
        chips={s.kind === "day" ? (chipsByDay.get(s.date!) ?? NO_CHIPS) : NO_CHIPS}
        chipStyle={chipStyle}
        people={state.meta.travelers}
        viewing={s.kind === "day" ? viewing : undefined}
        onViewing={setViewing}
        onReceipt={readOnly ? undefined : (itemId, file) => setReceiptFor({ file, itemId })}
        receiptsLabel={(itemId) => receiptsLabel(state.expenses, itemId)}
        bookingReceipts={(resIds) => receiptsLabel(state.expenses, resIds, "res")}
        legs={legsBySection.get(s.writeKey ?? s.key)}
        onLegMode={(legId, m) => setLegMode(doc, state, s.key, legId, m)}
        onLegBuffer={readOnly ? undefined : (legId, b) => setLegBuffer(doc, state, s.key, legId, b)}
        onChipClick={(r) => !readOnly && setEditingRes(r)}
        walkOn={walkOn}
        onToggleWalk={toggleWalk}
        onFocus={() => setFocus((f) => (f === s.key ? null : s.key))}
        onSelect={(itemId) => setSelectedId((cur) => (cur === itemId ? null : itemId))}
        onRename={s.listId ? (t) => renameList(doc, s.listId!, t) : undefined}
        onDeleteSection={s.listId ? () => void deleteSection(doc, s.listId!, s.title ?? "this section", s.items.length) : undefined}
        onAddPlace={(p, index, startTime) => {
          const newId = addPlace(doc, s.writeKey ?? s.key, p, index, { destination: state.meta.destination, near });
          // A "+" between bookings gives the place its time so it slots between them
          if (startTime) changeItem(doc, newId, { startTime });
          // Lists (Places to visit…) collect ideas: add them closed; a day's new stop opens
          if (s.kind === "day") setSelectedId(newId);
          revealAdded(newId);
        }}
        onAddNote={(text, index, startTime) => addItem(doc, s.writeKey ?? s.key, { kind: "note", name: text, ...(startTime ? { startTime } : {}) }, undefined, index)}
        {...(() => {
          // The day's hotel: tonight's, else the one checked out of this morning
          const h = s.kind === "day" && s.date ? state.reservations.find((r) => r.type === "lodging" && r.lat != null && r.startDate && r.endDate && r.startDate <= s.date! && r.endDate > s.date!) ?? state.reservations.find((r) => r.type === "lodging" && r.lat != null && r.endDate === s.date) : undefined;
          return h
            ? {
                hotelName: h.title,
                onAddHotel: (index?: number, startTime?: string) =>
                  addItem(doc, s.writeKey ?? s.key, { kind: "place", name: h.title, lat: h.lat, lng: h.lng, ...(h.address ? { address: h.address } : {}), stay: 60, restAt: h.id, ...(startTime ? { startTime } : {}) }, undefined, index),
              }
            : {};
        })()}
        onAddChecklist={(index, startTime) =>
          addItem(doc, s.writeKey ?? s.key, { kind: "checklist", name: "", checks: [{ id: Math.random().toString(36).slice(2, 10), text: "" }], ...(startTime ? { startTime } : {}) }, undefined, index)
        }
        onChange={(itemId, patch) => changeItem(doc, itemId, patch)}
        onDelete={(itemId) => removeItem(doc, itemId)}
        checked={readOnly ? undefined : checked}
        onCheck={readOnly ? undefined : onCheck}
        targets={readOnly ? undefined : targets}
        onMoveTo={readOnly ? undefined : (itemId, k) => moveItems(doc, [itemId], writeOf(k))}
        placedIn={new Map(s.items.map((it) => [it.id, sectionsOf(it.id)]))}
        onToggleSection={readOnly ? undefined : toggleSection}
        onCostDetails={readOnly ? undefined : setCostFor}
        subtitle={state.meta.subtitles?.[s.key]}
        collapsed={readOnly ? undefined : (state.meta.collapsed ?? []).includes(s.key)}
        onCollapsed={readOnly ? undefined : (on) => setCollapsed(doc, state, s.key, on)}
        onStay={readOnly ? undefined : (itemId, m) => updateItem(doc, itemId, { stay: m })}
        onSubtitle={(t) => setMetaEntry(doc, state, "subtitles", s.key, t)}
        {...dayProps(c, s)}
      />
      </GotItContext.Provider>
      {s.kind === "list" && view.sections[si + 1]?.kind !== "list" && !readOnly && <AddSection onAdd={(t) => addSection(doc, t)} />}
    </>
  );
}

/** Asks first (never a native confirm); undo brings it back. */
async function deleteSection(doc: Y.Doc, listId: string, title: string, count: number) {
  const ok = await askConfirm({
    title: `Delete "${title}"?`,
    body: count ? `Its ${count} ${count === 1 ? "item goes" : "items go"} too. You can undo this.` : "You can undo this.",
    confirmLabel: "Delete",
    danger: true,
  });
  if (ok) removeList(doc, listId);
}
