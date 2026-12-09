import type { ReactNode } from "react";
import { BedDouble, Car, Fuel, Landmark, Plane, Receipt, ShoppingBag, ShoppingCart, Ticket, TrainFront, Utensils, Wine } from "lucide-react";
import { CATEGORY_LABEL } from "../lib/budget";
import type { ExpenseCategory } from "../lib/trips";

/** Category colours (charts, icons) and icons, shared by the budget, receipts and charts. */
export const CAT_COLOR: Record<ExpenseCategory, string> = {
  flights: "#6aa8ff",
  lodging: "#c58cff",
  car: "#46c7c7",
  transit: "#3fb5e0",
  transport: "#3fb5e0",
  food: "#f2a65a",
  drinks: "#e07a9f",
  sightseeing: "#5fd68b",
  activities: "#9ad65f",
  shopping: "#f06b8b",
  gas: "#d6c25f",
  groceries: "#7fc8a9",
  other: "#9aa59f",
};

export const CAT_ICON: Record<ExpenseCategory, ReactNode> = {
  flights: <Plane />,
  lodging: <BedDouble />,
  car: <Car />,
  transit: <TrainFront />,
  transport: <TrainFront />,
  food: <Utensils />,
  drinks: <Wine />,
  sightseeing: <Landmark />,
  activities: <Ticket />,
  shopping: <ShoppingBag />,
  gas: <Fuel />,
  groceries: <ShoppingCart />,
  other: <Receipt />,
};

/** Every category, the everyday-spending ones first. */
export const PICK_ORDER: ExpenseCategory[] = ["food", "groceries", "drinks", "shopping", "activities", "sightseeing", "transit", "gas", "lodging", "car", "flights", "other"];

const SIZE = { sm: "px-2.5 py-1 text-[12.5px]", md: "px-3 py-1.5 text-[13px]", lg: "px-3.5 py-2 text-[14px]" } as const;

/** The one chip look: filled accent when on, muted otherwise. */
export const pill = (on: boolean, size: keyof typeof SIZE = "md") =>
  `inline-flex items-center gap-1.5 rounded-full font-semibold transition-colors disabled:opacity-40 ${SIZE[size]} ${on ? "bg-accent text-on-accent" : "bg-surface-2 text-muted ring-1 ring-inset ring-line hover:text-fg"}`;

export interface ChipOption<K> {
  key: K;
  label: ReactNode;
  title?: string;
  disabled?: boolean;
}

/** A row of chips; single or multi-select is up to isOn/onPick. */
export function Chips<K extends string | undefined>({
  options,
  isOn,
  onPick,
  size = "md",
  className = "",
  label,
}: {
  options: ChipOption<K>[];
  isOn: (k: K) => boolean;
  onPick: (k: K) => void;
  size?: keyof typeof SIZE;
  className?: string;
  /** Accessible name for the group. */
  label?: string;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.key ?? "__none"} type="button" aria-pressed={isOn(o.key)} title={o.title} disabled={o.disabled} onClick={() => onPick(o.key)} className={pill(isOn(o.key), size)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** People as chips: "Everyone" (optional, the undefined key) then each name. */
export function PeopleChips({
  people,
  isOn,
  onPick,
  everyone,
  disabled,
  size,
  className,
  label,
}: {
  people: string[];
  isOn: (name: string | undefined) => boolean;
  onPick: (name: string | undefined) => void;
  /** Label for a leading "everyone" chip (key undefined); leave out for none. */
  everyone?: string;
  disabled?: (name: string) => boolean;
  size?: keyof typeof SIZE;
  className?: string;
  label?: string;
}) {
  const options: ChipOption<string | undefined>[] = [...(everyone ? [{ key: undefined, label: everyone }] : []), ...people.map((p) => ({ key: p, label: p, disabled: disabled?.(p) }))];
  return <Chips options={options} isOn={isOn} onPick={onPick} size={size} className={className} label={label} />;
}

/** Every budget category as icon chips; one is always selected. */
export function CategoryPicker({ value, onPick, size = "md", className = "" }: { value: ExpenseCategory; onPick: (c: ExpenseCategory) => void; size?: keyof typeof SIZE; className?: string }) {
  const cur = value === "transport" ? "transit" : value;
  return (
    <Chips
      label="Category"
      size={size}
      className={className}
      options={PICK_ORDER.map((c) => ({
        key: c,
        label: (
          <>
            <span className="[&>svg]:size-3.5" style={cur === c ? undefined : { color: CAT_COLOR[c] }}>
              {CAT_ICON[c]}
            </span>
            {CATEGORY_LABEL[c]}
          </>
        ),
      }))}
      isOn={(c) => c === cur}
      onPick={onPick}
    />
  );
}
