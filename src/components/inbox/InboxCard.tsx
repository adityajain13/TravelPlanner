import { fmtTime } from "../TimeField";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { formatShort } from "../../lib/dates";
import { formatMoney } from "../../lib/fx";
import { PINNABLE, reservationTypeFor, type BookingChange, type Booking, type InboxItem } from "../../lib/inbox";
import type { Reservation } from "../../lib/trips";
import { BookingDetails } from "./BookingDetails";
import { BookingMap } from "./BookingMap";
import { InboxActions, type InboxAction } from "./InboxActions";

const summary = (b: Booking) =>
  [b.start_date && formatShort(b.start_date), b.start_time && fmtTime(b.start_time), b.confirmation && `#${b.confirmation}`, b.cost != null && formatMoney(b.cost, b.currency ?? "CAD")]
    .filter(Boolean)
    .join(" · ");

/** How the email relates to the trip: a new booking, a change to one already there, or a cancellation. */
export type CardView =
  | { kind: "new" }
  /** changes is undefined while the new details are still being looked up */
  | { kind: "update"; existing: Reservation; changes?: BookingChange[] }
  | { kind: "nochange"; existing: Reservation }
  | { kind: "cancel"; existing: Reservation }
  | { kind: "orphan-cancel" };

const TAG = {
  danger: "bg-danger/15 text-danger",
  accent: "bg-accent/15 text-accent",
  muted: "bg-surface-2 text-muted",
};

const refWhen = (r: Reservation) => [r.startDate && formatShort(r.startDate), r.startTime && fmtTime(r.startTime)].filter(Boolean).join(" ");
const refLine = (r: Reservation) => [r.title, refWhen(r)].filter(Boolean).join(" · ");

interface Props {
  item: InboxItem;
  icon: ReactNode;
  /** "Add to Dec 3" and the like */
  label: string;
  expanded: boolean;
  onToggle: () => void;
  busy: boolean;
  center?: [number, number];
  view: CardView;
  onAdd: () => void;
  onEdit: () => void;
  onDismiss: () => void;
  onUpdate: () => void;
  onCancel: () => void;
}

/** One forwarded booking: a summary line that expands to every detail and a map preview. */
export function InboxCard({ item, icon, label, expanded, onToggle, busy, center, view, onAdd, onEdit, onDismiss, onUpdate, onCancel }: Props) {
  const b = item.booking;
  // Details stay mounted once opened, so the map is looked up only the first time
  const [seen, setSeen] = useState(expanded);
  useEffect(() => {
    if (expanded) setSeen(true);
  }, [expanded]);
  const mappable = PINNABLE.has(b.type) && !!(b.address || b.location_name);

  // The tag, the booking it refers to, and the changes, shown without expanding
  const note = (() => {
    switch (view.kind) {
      case "update":
        return { tag: { text: "Update", tone: "accent" as const }, ref: `On the trip: ${refLine(view.existing)}` };
      case "nochange":
        return { tag: { text: "No changes", tone: "muted" as const }, ref: `On the trip: ${refLine(view.existing)}` };
      case "cancel":
        return { tag: { text: "Cancelled", tone: "danger" as const }, ref: `Removes: ${refLine(view.existing)}` };
      default:
        return null;
    }
  })();

  const actions: { primary?: InboxAction; secondary?: InboxAction; onEdit?: () => void } =
    view.kind === "update"
      ? { primary: { label: "Update booking", onClick: onUpdate, disabled: !view.changes }, secondary: { label: "Add as a new booking instead", onClick: onAdd } }
      : view.kind === "nochange"
        ? { secondary: { label: "Add as new anyway", onClick: onAdd } }
        : view.kind === "cancel"
          ? { primary: { label: "Remove booking", onClick: onCancel } }
          : view.kind === "orphan-cancel"
            ? {}
            : { primary: { label, onClick: onAdd }, onEdit: reservationTypeFor(b) ? onEdit : undefined };

  return (
    <li className="rounded-lg bg-surface p-3">
      <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex w-full items-start gap-2.5 text-left">
        <span className="mt-0.5 text-muted">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{b.title}</span>
          <span className="block text-xs text-muted">{summary(b)}</span>
        </span>
        <ChevronDown className={`mt-0.5 size-4 shrink-0 text-muted transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {(note || view.kind === "orphan-cancel") && (
        <div className="mt-2 space-y-2">
          {note && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className={`rounded-full px-2 py-0.5 font-semibold ${TAG[note.tag.tone]}`}>{note.tag.text}</span>
              <span className="min-w-0 text-muted [overflow-wrap:anywhere]">{note.ref}</span>
            </div>
          )}
          {view.kind === "update" &&
            (view.changes ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
                {view.changes.map((c) => (
                  <div key={c.field} className="contents">
                    <dt className="text-muted">{c.label}</dt>
                    <dd className="min-w-0 [overflow-wrap:anywhere]">
                      {c.from && (
                        <>
                          <span className="text-muted line-through">{c.from}</span>
                          <span className="text-muted"> → </span>
                        </>
                      )}
                      <span className="text-fg">{c.to}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-xs text-muted">Checking the booking…</p>
            ))}
          {view.kind === "orphan-cancel" && <p className="text-xs text-muted">Cancellation for a booking that isn't on this trip</p>}
        </div>
      )}
      {seen && (
        <div hidden={!expanded} className="mt-3 space-y-3">
          <BookingDetails b={b} subject={item.subject} />
          {mappable && <BookingMap b={b} center={center} />}
        </div>
      )}
      <div className="mt-3">
        <InboxActions busy={busy} primary={actions.primary} secondary={actions.secondary} onEdit={actions.onEdit} onDismiss={onDismiss} />
      </div>
    </li>
  );
}
