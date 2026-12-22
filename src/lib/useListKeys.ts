import { useEffect, useRef, useState, type KeyboardEvent } from "react";

/**
 * Up/Down moves through a list of suggestions (wrapping round), Enter picks the highlighted one (the top one
 * to begin with). Focus stays in the text field. Spread `field` on the input, `list` on the <ul> and
 * `row(i)` on each option.
 */
export function useListKeys<T>(id: string, rows: T[], pick: (row: T) => void, enabled = true) {
  const [active, setActive] = useState(0);
  const ul = useRef<HTMLUListElement>(null);
  useEffect(() => setActive(0), [rows]);

  const move = (by: number) => {
    const next = (active + by + rows.length) % rows.length;
    setActive(next);
    ul.current?.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: "nearest" });
  };
  const open = enabled && rows.length > 0;

  return {
    active,
    field: {
      role: "combobox" as const,
      "aria-autocomplete": "list" as const,
      "aria-expanded": open,
      "aria-controls": id,
      "aria-activedescendant": open ? `${id}-${active}` : undefined,
      onKeyDown: (e: KeyboardEvent) => {
        if (!open || e.nativeEvent.isComposing) return;
        if (e.key === "ArrowDown") (e.preventDefault(), move(1));
        else if (e.key === "ArrowUp") (e.preventDefault(), move(-1));
        else if (e.key === "Enter" && rows[active]) (e.preventDefault(), pick(rows[active]));
      },
    },
    list: { id, ref: ul, role: "listbox" as const },
    row: (i: number) => ({ id: `${id}-${i}`, role: "option" as const, "aria-selected": i === active, tabIndex: -1, onMouseMove: () => i !== active && setActive(i) }),
  };
}
