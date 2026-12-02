import { dtf } from "../lib/intl";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, ChevronDown, Copy, Loader2, Mail, Plus, RotateCcw, Trash2, UserPlus, X } from "lucide-react";
import { deleteInbox, fetchDeletedMail, fetchInboxHistory, fetchSenders, reimportMail, saveSenders, type DeletedMail, type InboxItem } from "../lib/inbox";
import { BOOKING_ICON } from "./InboxPanel";
import { askConfirm } from "./ConfirmDialog";

export const INBOX_ADDRESS = "trips@adityajain.ca";
/** This trip's own address: mail to trips+<id>@ goes straight to the trip (needs Email Routing subaddressing). */
export const tripAddress = (tripId?: string) => (tripId ? `trips+${tripId.toLowerCase()}@adityajain.ca` : INBOX_ADDRESS);

const STATUS: Record<NonNullable<InboxItem["status"]>, { label: string; cls: string }> = {
  pending: { label: "Waiting for review", cls: "bg-accent/15 text-accent" },
  added: { label: "Added", cls: "bg-surface-2 text-fg" },
  dismissed: { label: "Dismissed", cls: "bg-surface-2 text-muted" },
};

const whenLabel = (ms: number) => dtf(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);

/** Wanderlog's "Forward your confirmation" sheet, plus the list of everything forwarded so far. */
export function ForwardDialog({
  tripId,
  initialView = "forward",
  onClose,
  onDeleteEmail,
}: {
  tripId?: string;
  tripTitles?: Record<string, string>;
  initialView?: "forward" | "history";
  onClose: () => void;
  /** Remove what these inbox rows added to the trip; returns how many things were removed. */
  onDeleteEmail?: (rows: InboxItem[]) => number;
}) {
  const [view, setView] = useState(initialView);
  const [copied, setCopied] = useState(false);
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  // Kept emails whose bookings were deleted (null while loading); the ones imported again this session stay listed
  const [deleted, setDeleted] = useState<DeletedMail[] | null>(null);
  const [deletedError, setDeletedError] = useState<string | null>(null);
  const [imported, setImported] = useState<DeletedMail[]>([]);
  const [again, setAgain] = useState<string | null>(null);
  const [againErr, setAgainErr] = useState<Record<string, string>>({});
  const remove = async (g: EmailGroup) => {
    const added = g.rows.filter((r) => r.status === "added").length;
    if (!(await askConfirm({ title: `Delete "${g.subject || "this email"}"?`, body: added ? `The ${added} booking${added > 1 ? "s" : ""} it added ${added > 1 ? "are" : "is"} removed from the trip too.` : undefined }))) return;
    setDeleting(g.key);
    try {
      onDeleteEmail?.(g.rows);
      await Promise.all(g.rows.map((r) => deleteInbox(r.id)));
      setItems((xs) => xs?.filter((x) => !g.rows.some((r) => r.id === x.id)) ?? null);
      setDeleted(null); // reload: this email is now in the deleted list
    } catch {
      setError(navigator.onLine ? "Couldn't delete that email." : "You're offline.");
    } finally {
      setDeleting(null);
    }
  };
  // Per trip by default: this trip's emails plus any that didn't match a trip; old trips stay out
  const scope: "trip" | "all" = tripId ? "trip" : "all";

  useEffect(() => {
    if (view !== "history" || items) return;
    fetchInboxHistory()
      .then(setItems)
      .catch((e) => setError(e?.status === 401 ? "Sign in as the trip owner to see forwarded emails." : navigator.onLine ? "Couldn't load your emails." : "You're offline."));
  }, [view, items]);

  useEffect(() => {
    if (view !== "history" || deleted) return;
    fetchDeletedMail(tripId)
      .then(setDeleted)
      .catch(() => setDeletedError(navigator.onLine ? "Couldn't load deleted emails." : "You're offline."));
  }, [view, deleted, tripId]);

  const importAgain = async (d: DeletedMail) => {
    setAgain(d.id);
    setAgainErr(({ [d.id]: _, ...rest }) => rest);
    try {
      const saved = await reimportMail(d.id, tripId);
      if (!saved) throw new Error("No booking found in that email.");
      setImported((xs) => [d, ...xs.filter((x) => x.id !== d.id)]);
      // Both lists refresh: the email is back in the imported list, and out of the deleted one
      await Promise.all([fetchInboxHistory().then(setItems), fetchDeletedMail(tripId).then(setDeleted)]).catch(() => undefined);
    } catch (e) {
      const msg = (e as { status?: number }).status ? (e as Error).message : navigator.onLine ? "Couldn't import that email." : "You're offline.";
      setAgainErr((x) => ({ ...x, [d.id]: msg }));
    } finally {
      setAgain(null);
    }
  };

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(tripAddress(tripId));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked: the address is selectable */
    }
  };

  // This trip only; unmatched emails are sorted out from the home screen
  const shown = items?.filter((it) => scope === "all" || it.trip_id === tripId);

  return (
    <DialogShell onClose={onClose}>
      {view === "forward" ? (
        <ForwardPane tripId={tripId} copied={copied} onCopy={copy} onHistory={() => setView("history")} senderTripId={tripId && onDeleteEmail ? tripId : undefined} />
      ) : (
        <HistoryPane
          tripId={tripId}
          scope={scope}
          error={error}
          items={items}
          shown={shown}
          deleting={deleting}
          onBack={initialView === "forward" ? () => setView("forward") : undefined}
          onDeleteGroup={onDeleteEmail ? remove : undefined}
          footer={
            <DeletedEmails
              rows={[...imported, ...(deleted ?? []).filter((d) => !imported.some((i) => i.id === d.id))]}
              importedIds={new Set(imported.map((i) => i.id))}
              again={again}
              errors={againErr}
              loadError={deletedError}
              onImport={importAgain}
            />
          }
        />
      )}
    </DialogShell>
  );
}

/** Backdrop and the card; a click outside the card closes the sheet. */
function DialogShell({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return createPortal(
    <div className="fixed inset-0 z-[100] grid grid-cols-[minmax(0,1fr)] place-items-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="relative flex max-h-[85vh] w-full max-w-lg flex-col rounded-3xl border border-line bg-surface p-7 shadow-2xl max-sm:p-5">
        <button onClick={onClose} className="absolute top-4 right-4 grid size-9 place-items-center rounded-full border border-line text-muted hover:text-fg" aria-label="Close">
          <X className="size-4" />
        </button>

        {children}
      </div>
    </div>,
    document.body,
  );
}

/** The forward view: the address to copy, and (for the owner) who else can forward to this trip. */
function ForwardPane({
  tripId,
  copied,
  onCopy,
  onHistory,
  senderTripId,
}: {
  tripId?: string;
  copied: boolean;
  onCopy: () => void;
  onHistory: () => void;
  senderTripId?: string;
}) {
  return (
    <div className="text-center">
      <Mail className="mx-auto size-8 text-accent" />
      <h2 className="mt-3 font-display text-[26px]">Forward your confirmation</h2>
      <p className="mx-auto mt-2 max-w-sm text-[16px] leading-relaxed text-muted">
        {tripId
          ? "Forward booking emails from your own address to this trip's address. They land in this trip and wait for you to review."
          : "Forward booking emails from your own address. They wait for you to review."}
      </p>
      <div className="mt-6 flex items-center gap-2 rounded-2xl border border-line bg-bg p-2 pl-4">
        <span className="min-w-0 flex-1 text-left text-[15px] [overflow-wrap:anywhere] select-all sm:truncate sm:text-[16px]">
          {/* On phones it wraps at the @ (a <wbr>, so copying the text stays clean) */}
          {tripAddress(tripId).split("@")[0]}
          <wbr />@{tripAddress(tripId).split("@")[1]}
        </span>
        <button onClick={onCopy} className="flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2.5 text-[15px] font-bold text-on-accent">
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {senderTripId && <Senders tripId={senderTripId} />}
      <button onClick={onHistory} className="mt-5 rounded-full border border-accent/50 px-5 py-2.5 text-[15px] font-bold text-accent hover:bg-accent/10">
        Check imported emails
      </button>
    </div>
  );
}

/** The history view: everything forwarded so far, grouped by email. */
function HistoryPane({
  tripId,
  scope,
  error,
  items,
  shown,
  deleting,
  onBack,
  onDeleteGroup,
  footer,
}: {
  tripId?: string;
  scope: "trip" | "all";
  error: string | null;
  items: InboxItem[] | null;
  shown?: InboxItem[];
  deleting: string | null;
  onBack?: () => void;
  onDeleteGroup?: (g: EmailGroup) => void;
  footer?: React.ReactNode;
}) {
  return (
    <>
      <div className="flex items-center gap-2 pr-10">
        {onBack && (
          <button onClick={onBack} className="grid size-8 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg" aria-label="Back">
            <ArrowLeft className="size-4" />
          </button>
        )}
        <h2 className="font-display text-[24px]">Imported emails</h2>
      </div>
      {tripId && <p className="mt-1 text-[13px] text-muted">Emails for this trip. Ones that didn't match a trip are on the home screen.</p>}
      <div className="-mx-2 mt-4 min-h-0 overflow-y-auto px-2">
        <EmailList error={error} items={items} shown={shown} scope={scope} tripId={tripId} deleting={deleting} onDeleteGroup={onDeleteGroup} />
        {footer}
      </div>
    </>
  );
}

/** Loading, error, empty and list states of the history view. */
function EmailList({
  error,
  items,
  shown,
  scope,
  tripId,
  deleting,
  onDeleteGroup,
}: {
  error: string | null;
  items: InboxItem[] | null;
  shown?: InboxItem[];
  scope: "trip" | "all";
  tripId?: string;
  deleting: string | null;
  onDeleteGroup?: (g: EmailGroup) => void;
}) {
  if (error) return <p className="py-10 text-center text-muted">{error}</p>;
  if (!items)
    return (
      <div className="grid place-items-center py-12 text-muted">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  if (shown!.length === 0)
    return (
      <p className="py-10 text-center text-muted">
        {scope === "trip" && items.length ? "No emails for this trip yet." : "Nothing forwarded yet."} Send confirmations to <span className="break-all text-fg">{tripAddress(scope === "trip" ? tripId : undefined)}</span>.
      </p>
    );
  return (
    <ul className="space-y-2.5">
      {groupEmails(shown!).map((g) => (
        <EmailGroupCard key={g.key} g={g} deleting={deleting === g.key} onDelete={onDeleteGroup && (() => onDeleteGroup(g))} />
      ))}
    </ul>
  );
}

/** One forwarded email and the bookings it produced. */
function EmailGroupCard({ g, deleting, onDelete }: { g: EmailGroup; deleting: boolean; onDelete?: () => void }) {
  return (
    <li className="rounded-2xl border border-line bg-bg p-4">
      <div className="flex items-start gap-3">
        <Mail className="mt-0.5 size-5 shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold">{g.subject || "(no subject)"}</p>
          <p className="text-[12px] text-muted">Received {whenLabel(g.created)}</p>
        </div>
        {onDelete && (
          <button
            disabled={deleting}
            onClick={onDelete}
            className="grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-danger disabled:opacity-50"
            title="Delete this email and what it added (it can be imported again later)"
            aria-label="Delete email"
          >
            {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
          </button>
        )}
      </div>
      <ul className="mt-2.5 space-y-1.5 border-t border-line pt-2.5">
        {g.rows.map((it) => (
          <BookingRow key={it.id} it={it} />
        ))}
      </ul>
    </li>
  );
}

/** One booking from a forwarded email, with its review status. */
function BookingRow({ it }: { it: InboxItem }) {
  const st = STATUS[it.status ?? "pending"];
  return (
    <li className="flex items-center gap-2.5 text-[14px]">
      <span className="text-muted [&>svg]:size-4">{BOOKING_ICON[it.booking.type] ?? BOOKING_ICON.other}</span>
      <span className="min-w-0 flex-1 truncate">
        {it.booking.title}
        {it.booking.traveler && <span className="text-muted"> · {it.booking.traveler}</span>}
        {it.booking.forwarded_by && <span className="text-muted"> · from {it.booking.forwarded_by}</span>}
      </span>
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${st.cls}`}>{st.label}</span>
    </li>
  );
}

/** Emails whose bookings were deleted: collapsed by default, each can be imported again. */
function DeletedEmails({
  rows,
  importedIds,
  again,
  errors,
  loadError,
  onImport,
}: {
  rows: DeletedMail[];
  importedIds: Set<string>;
  again: string | null;
  errors: Record<string, string>;
  loadError: string | null;
  onImport: (d: DeletedMail) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!rows.length && !loadError) return null;
  return (
    <div className="mt-5 border-t border-line pt-4">
      {rows.length > 0 && (
        <>
          <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 text-left text-[15px] font-bold">
            <ChevronDown className={`size-4 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
            Deleted emails ({rows.length})
          </button>
          {open && (
            <ul className="mt-3 space-y-2">
              {rows.map((d) => {
                const done = importedIds.has(d.id);
                return (
                  <li key={d.id} className="flex items-start gap-3 rounded-2xl border border-line bg-bg p-3.5">
                    <Mail className="mt-0.5 size-5 shrink-0 text-muted" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-bold">{d.subject || "(no subject)"}</p>
                      <p className="text-[12px] text-muted">Received {whenLabel(d.received_at)}</p>
                      {done && <p className="mt-1 text-[12px] text-muted">Imported again — check the review list</p>}
                      {errors[d.id] && <p className="mt-1 text-[12px] text-danger">{errors[d.id]}</p>}
                    </div>
                    {!done && (
                      <button
                        disabled={again !== null}
                        onClick={() => onImport(d)}
                        className="flex shrink-0 items-center gap-1.5 rounded-full border border-accent/50 px-3 py-1.5 text-[13px] font-bold text-accent hover:bg-accent/10 disabled:opacity-50"
                      >
                        {again === d.id ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />} Import again
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      {loadError && <p className="text-[13px] text-danger">{loadError}</p>}
    </div>
  );
}

interface EmailGroup {
  key: string;
  subject: string;
  created: number;
  rows: InboxItem[];
}

/** Bookings from one forwarded email arrive as several rows with the same subject and time. */
function groupEmails(rows: InboxItem[]): EmailGroup[] {
  const m = new Map<string, EmailGroup>();
  for (const r of rows) {
    const key = `${r.subject}|${r.created_at}`;
    (m.get(key) ?? m.set(key, { key, subject: r.subject, created: r.created_at, rows: [] }).get(key)!).rows.push(r);
  }
  return [...m.values()].sort((a, b) => b.created - a.created);
}

/** Friends on the trip who can forward their own confirmations to this trip's address. */
function Senders({ tripId }: { tripId: string }) {
  const [emails, setEmails] = useState<string[] | null>(null);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    fetchSenders(tripId)
      .then(setEmails)
      .catch((e) => (e?.status === 401 || e?.status === 403 ? setHidden(true) : setErr(navigator.onLine ? "Couldn't load who can forward." : "You're offline.")));
  }, [tripId]);
  if (hidden) return null; // only the trip's owner manages this

  const save = async (next: string[]) => {
    setBusy(true);
    setErr(null);
    try {
      setEmails(await saveSenders(tripId, next));
      setDraft("");
    } catch {
      setErr(navigator.onLine ? "Couldn't save that." : "You're offline.");
    } finally {
      setBusy(false);
    }
  };
  const add = () => {
    const e = draft.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return setErr("That doesn't look like an email address.");
    if (emails?.includes(e)) return setDraft("");
    void save([...(emails ?? []), e]);
  };

  return (
    <div className="mt-6 rounded-2xl border border-line bg-bg p-4 text-left">
      <p className="flex items-center gap-2 text-[15px] font-bold">
        <UserPlus className="size-4 text-muted" /> Who else can forward
      </p>
      <p className="mt-1 text-[13px] text-muted">Travel companions added here can send their confirmations to this trip's address. You still review everything.</p>
      {emails && emails.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {emails.map((e) => (
            <li key={e} className="flex items-center gap-1.5 rounded-full bg-surface-2 py-1 pr-1.5 pl-3 text-[13px]">
              {e}
              <button disabled={busy} onClick={() => save(emails.filter((x) => x !== e))} className="grid size-5 place-items-center rounded-full text-muted hover:text-danger" aria-label={`Remove ${e}`}>
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(ev) => (ev.preventDefault(), add())} className="mt-3 flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 focus-within:border-accent">
        <input
          type="email"
          value={draft}
          onChange={(e) => (setDraft(e.target.value), setErr(null))}
          placeholder="friend@example.com"
          disabled={emails === null && !err}
          className="min-w-0 flex-1 bg-transparent py-1 text-[15px] outline-none placeholder:text-muted/60"
        />
        <button disabled={busy || !draft.trim()} className="flex items-center gap-1 rounded-lg px-2 py-1 text-[14px] font-bold text-accent disabled:opacity-40">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Add
        </button>
      </form>
      {err && <p className="mt-1.5 text-[12px] text-danger">{err}</p>}
    </div>
  );
}
