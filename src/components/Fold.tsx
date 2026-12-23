import { useState } from "react";
import { ChevronDown } from "lucide-react";

/** A Budget section heading that folds its list away; remembered on this device. */
export function useFolded(name: string): [boolean, () => void] {
  const key = `tp-budget-${name}-folded`;
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  const toggle = () =>
    setFolded((f) => {
      try {
        localStorage.setItem(key, f ? "0" : "1");
      } catch {
        /* no storage */
      }
      return !f;
    });
  return [folded, toggle];
}

/** A section title that folds its section. */
export function FoldHeading({ title, count, folded, onToggle }: { title: string; count: number; folded: boolean; onToggle: () => void }) {
  return (
    <button onClick={onToggle} aria-expanded={!folded} className="flex items-center gap-1.5 font-display text-lg hover:text-accent">
      <ChevronDown className={`size-4 text-muted transition-transform ${folded ? "-rotate-90" : ""}`} />
      {title}
      {count > 0 && <span className="font-sans text-[13px] font-semibold text-muted">· {count}</span>}
    </button>
  );
}
