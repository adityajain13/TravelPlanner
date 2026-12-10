import { useState } from "react";
import type * as Y from "yjs";
import { Modal } from "./Modal";
import { PlaceSearch } from "./PlaceSearch";
import { inputCls } from "./ui";
import { addPlace } from "../lib/itemActions";
import { addItem, daySection, listSection, type TripState } from "../lib/trips";
import { daysBetween, formatShort, todayISO } from "../lib/dates";

/** Text shared into the app (usually a Google Maps link): add it to a day or list as a place, or as a note. */
export function SharedTextDialog({ doc, state, text, onClose }: { doc: Y.Doc; state: TripState; text: string; onClose: () => void }) {
  const days = daysBetween(state.meta.startDate, state.meta.endDate);
  const today = todayISO();
  const [section, setSection] = useState(() =>
    days.includes(today) ? daySection(today) : days[0] ? daySection(days[0]) : state.lists[0] ? listSection(state.lists[0].id) : "",
  );
  const addNote = () => {
    addItem(doc, section, { kind: "note", name: text });
    onClose();
  };

  return (
    <Modal onClose={onClose} title="Add to trip" size="md">
      <div className="line-clamp-4 rounded-xl bg-surface-2 p-3 text-[13px] text-muted break-words">{text}</div>
      <label className="mt-4 mb-1 block text-[13px] font-semibold text-muted">Day or list</label>
      <select value={section} onChange={(e) => setSection(e.target.value)} className={inputCls}>
        <optgroup label="Days">
          {days.map((d) => (
            <option key={d} value={daySection(d)}>
              {formatShort(d)}
            </option>
          ))}
        </optgroup>
        {state.lists.length > 0 && (
          <optgroup label="Lists">
            {state.lists.map((l) => (
              <option key={l.id} value={listSection(l.id)}>
                {l.title}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <div className="mt-4">
        <PlaceSearch
          autoFocus
          initialQuery={text}
          near={state.meta.center}
          countryCode={state.meta.countryCode}
          onPick={(p) => {
            addPlace(doc, section, p, undefined, { destination: state.meta.destination, near: state.meta.center });
            onClose();
          }}
          onNote={addNote}
          placeholder="Search for the place"
        />
      </div>
      <button type="button" onClick={addNote} className="mt-3 w-full rounded-full border border-line px-4 py-2 text-sm font-semibold text-muted hover:text-fg">
        Add as a note instead
      </button>
    </Modal>
  );
}
