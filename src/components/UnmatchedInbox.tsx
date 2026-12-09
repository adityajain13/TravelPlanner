import { useEffect, useState } from "react";
import { Check, ChevronDown, Mail, Trash2 } from "lucide-react";
import type { TripIndexRow } from "../lib/db";
import { patchInbox, type InboxItem } from "../lib/inbox";
import { formatShort } from "../lib/dates";
import { formatMoney } from "../lib/fx";
import { BOOKING_ICON } from "./InboxPanel";
import { Modal } from "./Modal";
import { BookingDetails } from "./inbox/BookingDetails";

/** Home: "N unmatched emails" button, opening a sheet to send each to a trip or delete it. */
export function UnmatchedInbox({ items, trips, onChange, initiallyOpen = false }: { items: InboxItem[]; trips: TripIndexRow[]; onChange: () => void; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  if (items.length === 0) return null;
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 rounded-full border border-accent/50 bg-accent/10 px-4 py-2 text-sm font-semibold text-accent hover:bg-accent/20"
        title="Forwarded emails that didn't match a trip"
      >
        <Mail className="size-4" /> {items.length}
        <span className="max-sm:hidden"> unmatched</span>
      </button>
      {open && <UnmatchedSheet items={items} trips={trips} onChange={onChange} onClose={() => setOpen(false)} />}
    </>
  );
}

function UnmatchedSheet({ items, trips, onChange, onClose }: { items: InboxItem[]; trips: TripIndexRow[]; onChange: () => void; onClose: () => void }) {
  const mine = trips.filter((t) => !t.shareToken).sort((a, b) => (b.startDate ?? "").localeCompare(a.startDate ?? ""));
  const [busy, setBusy] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  useEffect(() => {
    if (!items.length) onClose();
  }, [items.length, onClose]);
  const act = async (id: string, body: Parameters<typeof patchInbox>[1]) => {
    setBusy(id);
    try {
      await patchInbox(id, body);
      onChange();
    } finally {
      setBusy(null);
      setPicking(null);
    }
  };

  // Suggest trips whose dates are near the booking
  const near = (date?: string) =>
    date ? mine.filter((t) => t.startDate && t.endDate && Math.abs(new Date(date).getTime() - new Date(t.startDate).getTime()) < 45 * 86400000).slice(0, 2) : [];

  return (
    <Modal title="Unmatched emails" size="lg" scroll={false} onClose={onClose}>
        <p className="mt-1 text-[14px] text-muted">These didn't fit any trip's dates. Send each to a trip to review it there, or delete it.</p>
        <ul className="-mx-1 mt-4 min-h-0 space-y-2.5 overflow-y-auto px-1">
          {items.map((it) => (
            <UnmatchedRow
              key={it.id}
              it={it}
              mine={mine}
              sugg={near(it.booking.start_date)}
              busy={busy}
              picking={picking}
              setPicking={setPicking}
              act={act}
            />
          ))}
        </ul>
    </Modal>
  );
}

/** One unmatched email: tap the title to open its full details, then send it to a trip or delete it. */
function UnmatchedRow({
  it,
  mine,
  sugg,
  busy,
  picking,
  setPicking,
  act,
}: {
  it: InboxItem;
  mine: TripIndexRow[];
  sugg: TripIndexRow[];
  busy: string | null;
  picking: string | null;
  setPicking: (id: string | null) => void;
  act: (id: string, body: Parameters<typeof patchInbox>[1]) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const b = it.booking;
  return (
    <li className="rounded-2xl border border-line bg-bg p-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-muted [&>svg]:size-5">{BOOKING_ICON[b.type] ?? BOOKING_ICON.other}</span>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="min-w-0 flex-1 text-left">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-[16px] font-bold">{b.title}</span>
            <ChevronDown className={`size-4 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
          </span>
          <span className="block truncate text-[13px] text-muted">
            {[b.start_date && formatShort(b.start_date), b.cost != null && formatMoney(b.cost, b.currency ?? "CAD"), it.subject].filter(Boolean).join(" · ")}
          </span>
        </button>
        <button
          disabled={busy === it.id}
          onClick={() => act(it.id, { status: "dismissed" })}
          className="grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-danger"
          title="Delete"
          aria-label="Delete"
        >
          <Trash2 className="size-4" />
        </button>
      </div>
      {open && (
        <div className="mt-3 border-t border-line pt-3">
          <BookingDetails b={b} subject={it.subject ?? ""} />
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {(picking === it.id ? mine : sugg.length ? sugg : mine.slice(0, 3)).map((t) => (
          <button
            key={t.id}
            disabled={busy === it.id}
            onClick={() => act(it.id, { trip_id: t.id })}
            className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[13px] font-semibold text-muted hover:border-accent hover:text-fg disabled:opacity-50"
          >
            <Check className="size-3.5" /> {t.title}
          </button>
        ))}
        {picking !== it.id && mine.length > (sugg.length || 3) && (
          <button onClick={() => setPicking(it.id)} className="rounded-full px-3 py-1 text-[13px] font-semibold text-muted hover:text-fg">
            Other trip…
          </button>
        )}
      </div>
    </li>
  );
}
