import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { locate, parseList, sortRows, type ListRow } from "../../lib/beenList";
import type { PlaceEntry } from "../../lib/visited";

/** Adds a whole list at once: paste it, see what's new, add it. */
export function PasteList({ countries, cities, places, onAdd, onDone }: { countries: PlaceEntry[]; cities: PlaceEntry[]; places: PlaceEntry[]; onAdd: (rows: ListRow[]) => void; onDone: () => void }) {
  const [text, setText] = useState("");
  const [at, setAt] = useState<number | null>(null);
  const { rows, bad } = useMemo(() => parseList(text), [text]);
  const { fresh, had } = useMemo(() => sortRows(rows, { countries, cities, places }), [rows, countries, cities, places]);

  const add = async () => {
    const out: ListRow[] = [];
    for (const [i, r] of fresh.entries()) {
      setAt(i);
      out.push(await locate(r));
    }
    onAdd(out);
    onDone();
  };

  return (
    <div className="mt-3 rounded-2xl border border-line bg-bg p-3">
      <label className="block">
        <span className="text-[13px] text-muted">One a line, with the country: Paris, France</span>
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          readOnly={at != null}
          rows={6}
          spellCheck={false}
          className="mt-2 w-full resize-y rounded-xl border border-line bg-surface px-3 py-2 text-[14px] focus:border-accent focus:outline-none"
        />
      </label>
      {rows.length > 0 && (
        <p className="mt-2 text-[13px]" role="status">
          <span className="font-semibold">{fresh.length} to add</span>
          {had.length > 0 && <span className="text-muted"> · {had.length} already on your list</span>}
        </p>
      )}
      {fresh.length > 0 && <p className="mt-1 max-h-28 overflow-y-auto text-[13px] text-muted">{fresh.map((r) => r.name).join(", ")}</p>}
      {bad.length > 0 && <p className="mt-2 text-[13px] text-danger">Couldn't tell the country for: {bad.join("; ")}</p>}
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onDone} disabled={at != null} className="rounded-full px-4 py-2 text-[14px] font-semibold text-muted hover:text-fg">
          Cancel
        </button>
        <button type="button" onClick={() => void add()} disabled={!fresh.length || at != null} className="flex items-center gap-2 rounded-full bg-accent px-4 py-2 text-[14px] font-bold text-on-accent disabled:opacity-50">
          {at != null && <Loader2 className="size-4 animate-spin" />}
          {at != null ? `Adding ${at + 1} of ${fresh.length}` : `Add ${fresh.length || ""}`.trim()}
        </button>
      </div>
    </div>
  );
}
