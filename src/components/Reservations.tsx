import { dtf } from "../lib/intl";
import { WalkButton } from "./WalkButton";
import { walkable } from "../lib/walkTargets";
import { RichField, RichText } from "./RichText";
import { airportsNow, flightAirports, localToUtc, travelInstant } from "../lib/airports";
import { Fragment, useState } from "react";
import { CurrencySelect } from "./CurrencySelect";
import { UpdatedPill } from "./ChangedBooking";
import { DateField } from "./DatePicker";
import { TimeField } from "./TimeField";
import { AddressSearch } from "./AddressSearch";
import type * as Y from "yjs";
import { BedDouble, Car, ChevronDown, Inbox, Loader2, Mail, PenLine, Pencil, Plane, Plus, Ticket, TrainFront, Trash2, Utensils, X } from "lucide-react";
import { PlaceSearch } from "./PlaceSearch";
import { ForwardDialog } from "./ForwardDialog";
import { MailViewer } from "./MailViewer";
import { askConfirm } from "./ConfirmDialog";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import type { PlaceResult } from "../lib/photon";
import { mergeReservations, patchReservation, removeFromEmail, removeReservation, saveReservation, sortReservations, travelerKey, updateMeta, type Reservation, type ReservationType, type TripState } from "../lib/trips";
import { changesBetween, duplicateOf, updatePatch } from "../lib/inbox";
import { locateBooking } from "../lib/locate";
import { formatMoney } from "../lib/fx";
import { inputCls } from "./NewTripDialog";
import { LiveLine } from "./LiveFlight";

export const RES_ICON: Record<ReservationType, React.ReactNode> = {
  flight: <Plane className="size-4" />,
  lodging: <BedDouble className="size-4" />,
  car: <Car className="size-4" />,
  train: <TrainFront className="size-4" />,
  restaurant: <Utensils className="size-4" />,
  other: <Ticket className="size-4" />,
};

export const RES_LABEL: Record<ReservationType, string> = {
  flight: "Flights",
  lodging: "Lodging",
  car: "Rental cars",
  train: "Trains & buses",
  restaurant: "Restaurants",
  other: "Other",
};

export const RES_SINGULAR: Record<ReservationType, string> = {
  flight: "Flight",
  lodging: "Lodging",
  car: "Rental car",
  train: "Train / bus",
  restaurant: "Restaurant",
  other: "Other",
};

/** Field labels per type; a missing label hides that field. */
const FIELDS: Record<ReservationType, Partial<Record<"title" | "from" | "to" | "address" | "start" | "end", string>>> = {
  flight: { title: "Flight (e.g. AC1 Air Canada)", from: "From (airport)", to: "To (airport)", start: "Departs", end: "Arrives" },
  lodging: { title: "Name", address: "Address", start: "Check-in", end: "Check-out" },
  car: { title: "Company", from: "Pick-up location", to: "Drop-off location", start: "Pick-up", end: "Drop-off" },
  train: { title: "Train / bus (e.g. Nozomi 21)", from: "From", to: "To", start: "Departs", end: "Arrives" },
  restaurant: { title: "Restaurant", address: "Address", start: "Reservation" },
  other: { title: "Title", address: "Address", start: "Starts", end: "Ends" },
};

const GEOCODE: ReservationType[] = ["lodging", "restaurant", "other"];


const ADD_LABEL: Record<ReservationType, string> = {
  flight: "flight",
  lodging: "lodging",
  car: "rental car",
  train: "train or bus",
  restaurant: "restaurant",
  other: "reservation",
};
const SECTION_TITLE: Record<ReservationType, string> = { ...RES_LABEL, lodging: "Hotels and lodging", train: "Trains and buses", other: "Other reservations" };
/** Types where "search for a place" makes sense (a venue with an address). */
const SEARCHABLE: ReservationType[] = ["lodging", "car", "restaurant", "other"];

// "Fri, 2nd Dec"
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
function niceDate(d?: string) {
  if (!d) return "";
  const dt = new Date(`${d}T00:00:00Z`);
  const wd = dtf("en", { weekday: "short", timeZone: "UTC" }).format(dt);
  const mo = dtf("en", { month: "short", timeZone: "UTC" }).format(dt);
  return `${wd}, ${ordinal(dt.getUTCDate())} ${mo}`;
}
const niceTime = (t?: string) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return dtf(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(Date.UTC(2000, 0, 1, h, m));
};
const at = (d?: string, t?: string) => [niceDate(d), niceTime(t)].filter(Boolean).join(" • ");

export function ReservationsPanel({ doc, state, readOnly, tripId, canForward, walkOn, onToggleWalk }: { doc: Y.Doc; state: TripState; readOnly: boolean; tripId?: string; canForward?: boolean; walkOn?: Set<string>; onToggleWalk?: (id: string) => void }) {
  const [editing, setEditing] = useState<Partial<Reservation> | null>(null);
  const [forward, setForward] = useState<"forward" | "history" | null>(null);
  const [collapsed, setCollapsed] = useState<Set<ReservationType>>(new Set());
  const types = Object.keys(RES_LABEL) as ReservationType[];
  const currency = state.meta.currency ?? "CAD";
  const tripTitles = useLiveQuery(async () => Object.fromEntries((await db.trips.toArray()).map((t) => [t.id, t.title])), []);

  return (
    <div className="px-2 pt-6 pb-4">
      {canForward && !readOnly && (
        <div className="mb-2 flex flex-wrap gap-2">
          <button onClick={() => setForward("forward")} className="flex items-center gap-2 rounded-full border border-line px-4 py-2 text-[15px] font-semibold text-muted hover:border-accent hover:text-fg">
            <Mail className="size-4" /> Forward a confirmation
          </button>
          <button onClick={() => setForward("history")} className="flex items-center gap-2 rounded-full px-4 py-2 text-[15px] font-semibold text-muted hover:bg-surface-2 hover:text-fg">
            <Inbox className="size-4" /> Imported emails
          </button>
        </div>
      )}

      {types.map((t) => {
        const list = sortReservations(state.reservations.filter((r) => r.type === t));
        if (readOnly && !list.length) return null;
        const open = !collapsed.has(t);
        return (
          <section key={t} id={`res-${t}`} className="scroll-mt-28 border-b border-line/70 py-7 last:border-b-0">
            <button
              onClick={() => setCollapsed((c) => (c.has(t) ? new Set([...c].filter((x) => x !== t)) : new Set(c).add(t)))}
              className="flex w-full items-center gap-2.5 text-left"
            >
              <ChevronDown className={`size-5 text-muted transition-transform ${open ? "" : "-rotate-90"}`} />
              <h3 className="font-display text-[26px] leading-tight">{SECTION_TITLE[t]}</h3>
              {list.length > 0 && <span className="text-[15px] text-muted tabular-nums">{list.length}</span>}
            </button>

            {open && (
              <>
                <ul className="mt-5 space-y-4">
                  {list.map((r) => {
                    // A forwarded change imported as a new booking: offered as a merge into the one it changes
                    const older = readOnly ? undefined : duplicateOf(r, state.reservations);
                    return (
                      <Fragment key={r.id}>
                        {older && <DuplicateBanner doc={doc} older={older} newer={r} />}
                        <ReservationCard r={r} currency={currency} readOnly={readOnly} onEdit={() => setEditing(r)} onDelete={async () => (await askConfirm({ title: `Delete ${r.title}?`, body: "Its cost leaves the budget too." })) && removeReservation(doc, r.id)} walkShown={walkOn?.has(`res:${r.id}`)} onWalk={walkable(r) && onToggleWalk ? () => onToggleWalk(`res:${r.id}`) : undefined} onGotIt={readOnly ? undefined : (x) => patchReservation(doc, x.id, { changedAt: undefined, lastChanges: undefined })} />
                      </Fragment>
                    );
                  })}
                </ul>
                {!readOnly && (
                  <AddRow
                    type={t}
                    hasAny={list.length > 0}
                    near={state.meta.center}
                    onManual={() => setEditing({ type: t, startDate: state.meta.startDate })}
                    onPlace={(p) => setEditing({ type: t, startDate: state.meta.startDate, title: p.name, address: p.address, lat: p.lat, lng: p.lng })}
                    onForward={canForward ? () => setForward("forward") : undefined}
                  />
                )}
              </>
            )}
          </section>
        );
      })}

      {editing && <ReservationForm doc={doc} state={state} initial={editing} onClose={() => setEditing(null)} />}
      {forward && (
        <ForwardDialog
          tripId={tripId}
          tripTitles={tripTitles}
          initialView={forward}
          onClose={() => setForward(null)}
          onDeleteEmail={readOnly ? undefined : (rows) => removeFromEmail(doc, rows.map((r) => r.id), rows.filter((r) => r.status === "added").map((r) => ({ title: r.booking.title, startDate: r.booking.start_date })))}
        />
      )}
    </div>
  );
}

/** Wanderlog-style booking card: details on the left, confirmation # and cost on the right. */
/** Banner above a booking that looks like a forwarded change to `older`: merge it in, or keep both. */
function DuplicateBanner({ doc, older, newer }: { doc: Y.Doc; older: Reservation; newer: Reservation }) {
  const merge = () => {
    const changes = changesBetween(older, newer);
    mergeReservations(
      doc,
      older.id,
      {
        ...updatePatch(older, newer),
        ...(!older.inboxId && newer.inboxId ? { inboxId: newer.inboxId } : {}),
        ...(changes.length ? { changedAt: Date.now(), lastChanges: changes.map(({ label, from, to }) => ({ label, from, to })) } : {}),
      },
      newer.id,
      { by: "me", label: "Merge" },
    );
  };
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-dashed border-accent px-4 py-3 text-[14px]">
      <span className="min-w-0 flex-1 text-muted">
        Looks like an update to <span className="font-semibold text-fg">{older.title}</span>
        {older.startDate && <>, {niceDate(older.startDate)}</>}
      </span>
      <span className="flex shrink-0 gap-2">
        <button onClick={merge} className="rounded-full bg-accent px-3 py-1 text-[13px] font-semibold text-on-accent">
          Merge
        </button>
        <button onClick={() => patchReservation(doc, newer.id, { notDuplicateOf: older.id })} className="rounded-full border border-line px-3 py-1 text-[13px] font-semibold text-muted hover:text-fg">
          Keep both
        </button>
      </span>
    </li>
  );
}

function ReservationCard({ r, currency, readOnly, onEdit, onDelete, walkShown, onWalk, onGotIt }: { r: Reservation; currency: string; readOnly: boolean; onEdit: () => void; onDelete: () => void; walkShown?: boolean; onWalk?: () => void; onGotIt?: (r: Reservation) => void }) {
  const f = FIELDS[r.type];
  const route = r.from || r.to ? [r.from, r.to].filter(Boolean).join(" → ") : null;
  const twoStep = r.type === "car" || r.type === "flight" || r.type === "train";
  const [mailOpen, setMailOpen] = useState(false);
  // The modal sits beside the card, not inside it: clicks in it would otherwise reach the card's edit handler
  return (
    <>
    <li
      data-res={r.id}
      onClick={readOnly ? undefined : onEdit}
      className={`group relative flex gap-5 rounded-2xl border border-line/70 bg-surface p-5 transition-colors max-sm:flex-col max-sm:gap-3 ${readOnly ? "" : "cursor-pointer hover:border-line hover:bg-surface-2/60"}`}
    >
      <div className="min-w-0 flex-1">
        <p className="text-[18px] leading-snug font-bold">
          {r.title}
          {r.traveler && <span className="ml-2 inline-flex translate-y-[-2px] rounded-full bg-surface-2 px-2.5 py-0.5 align-middle text-[12px] font-semibold text-muted">{r.traveler}</span>}
          <UpdatedPill r={r} onGotIt={onGotIt} className="ml-2 translate-y-[-2px]" />
        </p>
        {route && <p className="mt-0.5 text-[15px] text-muted">{route}</p>}
        {!twoStep && r.address && <p className="mt-0.5 truncate text-[14px] text-muted">{r.address}</p>}
        {twoStep ? (
          <div className="mt-3 space-y-2.5 text-[16px]">
            {r.startDate && (
              <div>
                <p>
                  <span className="text-muted">{f.start}: </span>
                  {at(r.startDate, r.startTime)}
                </p>
                {r.type === "car" && r.from && <p className="text-[13px] text-muted">{r.from}</p>}
              </div>
            )}
            {r.endDate && f.end && (
              <div>
                <p>
                  <span className="text-muted">{f.end}: </span>
                  {at(r.endDate, r.endTime)}
                </p>
                {r.type === "car" && r.to && <p className="text-[13px] text-muted">{r.to}</p>}
              </div>
            )}
            {r.type === "flight" && <LiveLine r={r} className="text-[14px]" />}
          </div>
        ) : (
          (r.startDate || r.endDate) && (
            <p className="mt-3 text-[16px]">
              {at(r.startDate, r.startTime)}
              {r.endDate && f.end && r.endDate !== r.startDate ? ` — ${at(r.endDate, r.endTime)}` : ""}
            </p>
          )
        )}
        {r.notes && <RichText text={r.notes} className="mt-3 text-[15px] text-muted" />}
      </div>
      {(r.confirmation || r.cost != null) && (
        <div className="w-44 shrink-0 border-l border-line pl-5 max-sm:w-auto max-sm:border-t max-sm:border-l-0 max-sm:pt-3 max-sm:pl-0">
          {r.confirmation && (
            <>
              <p className="text-[11px] font-bold tracking-wider text-muted uppercase">Confirmation #</p>
              <p className="mt-1 font-mono text-[17px] break-all">{r.confirmation}</p>
            </>
          )}
          {r.cost != null && (
            <span className="mt-3 inline-block rounded-full border border-line px-2.5 py-0.5 text-[13px] font-semibold text-muted">{formatMoney(r.cost, r.costCurrency ?? currency)}</span>
          )}
        </div>
      )}
      {(!readOnly || onWalk || r.inboxId) && (
        <div className="absolute top-3 right-3 flex gap-0.5" onClick={(e) => e.stopPropagation()}>
          {/* The eye and the email stay visible (and work read-only); edit and delete show on hover */}
          {onWalk && <WalkButton on={!!walkShown} onToggle={onWalk} className="grid size-8 place-items-center rounded-full bg-surface" />}
          {r.inboxId && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setMailOpen(true);
              }}
              className="grid size-8 place-items-center rounded-full bg-surface text-muted hover:text-fg"
              title="View the email it came from"
            >
              <Mail className="size-4" />
            </button>
          )}
          {!readOnly && (
            <>
              <button onClick={onEdit} className="grid size-8 place-items-center rounded-full bg-surface text-muted opacity-0 transition-opacity group-hover:opacity-100 max-md:opacity-100 hover:text-fg" title="Edit">
                <Pencil className="size-4" />
              </button>
              <button onClick={onDelete} className="grid size-8 place-items-center rounded-full bg-surface text-muted opacity-0 transition-opacity group-hover:opacity-100 max-md:opacity-100 hover:text-danger" title="Delete">
                <Trash2 className="size-4" />
              </button>
            </>
          )}
        </div>
      )}
    </li>
    {mailOpen && r.inboxId && <MailViewer inboxId={r.inboxId} onClose={() => setMailOpen(false)} />}
    </>
  );
}

/** "+ Add another lodging" → search for the place, type it in, or forward the confirmation email. */
function AddRow({ type, hasAny, near, onManual, onPlace, onForward }: { type: ReservationType; hasAny: boolean; near?: [number, number]; onManual: () => void; onPlace: (p: PlaceResult) => void; onForward?: () => void }) {
  const [searching, setSearching] = useState(false);
  const btn = "flex items-center gap-2 rounded-full px-3 py-2 text-[15px] font-bold text-muted hover:bg-surface-2 hover:text-fg";
  if (searching)
    return (
      <div className="mt-4" data-popover>
        <PlaceSearch autoFocus near={near} onPick={(p) => (setSearching(false), onPlace(p))} onNote={() => (setSearching(false), onManual())} onCancel={() => setSearching(false)} />
      </div>
    );
  return (
    <div className={`${hasAny ? "mt-4" : "mt-3"} -ml-3 flex flex-wrap items-center gap-1`}>
      {SEARCHABLE.includes(type) ? (
        <button onClick={() => setSearching(true)} className={btn}>
          <Plus className="size-4" /> Add {hasAny ? "another " : ""}
          {ADD_LABEL[type]}
        </button>
      ) : (
        <button onClick={onManual} className={btn}>
          <Plus className="size-4" /> Add {hasAny ? "another " : ""}
          {ADD_LABEL[type]}
        </button>
      )}
      {SEARCHABLE.includes(type) && (
        <button onClick={onManual} className={btn}>
          <PenLine className="size-4" /> Enter details
        </button>
      )}
      {onForward && (
        <button onClick={onForward} className={btn}>
          <Mail className="size-4" /> Forward email
        </button>
      )}
    </div>
  );
}

/** The same booking for several travellers: one copy each (same type, name, date and time). */
const sameBooking = (a: Partial<Reservation>, b: Partial<Reservation>) =>
  a.type === b.type && a.title === b.title && (a.startDate ?? "") === (b.startDate ?? "") && (a.startTime ?? "") === (b.startTime ?? "") && (a.endDate ?? "") === (b.endDate ?? "");

/** What differs per traveller on a shared booking. */
type Person = { id?: string; traveler?: string; confirmation?: string; cost?: number; costCurrency?: string; notes?: string };

export function ReservationForm({ doc, state, initial, onClose, onSaved }: { doc: Y.Doc; state: TripState; initial: Partial<Reservation>; onClose: () => void; /** after a successful save, e.g. to mark a forwarded email as added */ onSaved?: () => void }) {
  const currency = state.meta.currency ?? "CAD";
  const [r, setR] = useState<Partial<Reservation>>({ costCurrency: currency, ...initial });
  // Everyone on this booking: the details are edited once, seats/notes/cost per person
  const [copies0] = useState(() => (initial.id ? state.reservations.filter((o) => o.id === initial.id || sameBooking(o, initial)).sort((a, b) => (a.traveler ?? "").localeCompare(b.traveler ?? "")) : [])); // A–Z, like the cards
  const [who, setWho] = useState<Person[]>(() => (copies0.length ? copies0.map((o) => asPerson(o, currency)) : [asPerson(r, currency)]));
  const multi = who.length > 1;
  const setPerson = (i: number, patch: Partial<Person>) => setWho((w) => w.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const toggle = (t: string | undefined) => setWho((w) => toggleTraveler(w, t));
  const [busy, setBusy] = useState(false);
  const type = (r.type ?? "other") as ReservationType;
  const f = FIELDS[type];
  const set = (patch: Partial<Reservation>) => setR((x) => ({ ...x, ...patch }));

  const [picked, setPicked] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!r.title?.trim()) return;
    setBusy(true);
    const geo = await locateUnpinned(r, initial, type, picked, state.meta.center);
    saveBookingCopies({ doc, state, r, title: r.title.trim(), initial, type, who, copies0, geo });
    onSaved?.();
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 grid grid-cols-[minmax(0,1fr)] place-items-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl border border-line bg-surface p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-display text-2xl">
            <span className="text-muted">{RES_ICON[type]}</span>
            {initial.id ? "Edit" : "Add"} {RES_SINGULAR[type].toLowerCase()}
          </h2>
          <button type="button" onClick={onClose} className="text-muted hover:text-fg" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        {f.title && <TextRow label={f.title} value={r.title} required onChange={(v) => set({ title: v })} />}
        <div className="block space-y-1">
          <span className="text-xs text-muted">For (pick everyone on it; each gets their own seat, notes and cost)</span>
          <TravelerChips travelers={state.meta.travelers ?? []} who={who} onToggle={toggle} />
        </div>
        {f.from && <TextRow label={f.from} value={r.from} onChange={(v) => set({ from: v })} />}
        {f.to && <TextRow label={f.to} value={r.to} onChange={(v) => set({ to: v })} />}
        {f.address && (
          <div className="block space-y-1">
            <span className="text-xs text-muted">{f.address}</span>
            <AddressSearch
              value={r.address}
              pinned={r.lat != null}
              near={state.meta.center}
              className={inputCls}
              onType={(address) => (set({ address, lat: undefined, lng: undefined }), setPicked(false))}
              onPick={(p) => (set({ address: p.address, lat: p.lat, lng: p.lng, ...(r.title?.trim() ? {} : { title: p.name }) }), setPicked(true))}
            />
          </div>
        )}
        {f.start && <DateTimeRow label={f.start} date={r.startDate} time={r.startTime} onDateChange={(v) => set({ startDate: v })} onTimeChange={(v) => set({ startTime: v })} />}
        {f.end && (
          <DateTimeRow label={f.end} date={r.endDate} time={r.endTime} dateMin={r.startDate} timeNear={r.startTime} onDateChange={(v) => set({ endDate: v })} onTimeChange={(v) => set({ endTime: v })} />
        )}
        {who.map((p, i) => (
          <PersonFields key={p.id ?? `new-${p.traveler}`} p={p} multi={multi} onPatch={(patch) => setPerson(i, patch)} />
        ))}
        <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent py-2.5 font-semibold text-on-accent disabled:opacity-60">
          {busy && <Loader2 className="size-4 animate-spin" />} Save
        </button>
      </form>
    </div>
  );
}

/** Everything one traveller's copy of a booking keeps (the shared details live on the booking itself). */
const asPerson = (o: Partial<Reservation>, currency: string): Person => ({ id: o.id, traveler: o.traveler, confirmation: o.confirmation, cost: o.cost, costCurrency: o.costCurrency ?? currency, notes: o.notes });

/** Who is on the booking after one chip is tapped; "Everyone" (undefined) collapses to a single booking for all. */
function toggleTraveler(w: Person[], t: string | undefined): Person[] {
  if (t === undefined) return [{ ...w[0], traveler: undefined }]; // "Everyone": one booking for all
  if (w.some((x) => x.traveler === t)) return w.length > 1 ? w.filter((x) => x.traveler !== t) : [{ ...w[0], traveler: undefined }];
  if (w.length === 1 && !w[0].traveler) return [{ ...w[0], traveler: t }];
  return [...w, { traveler: t, costCurrency: w[0].costCurrency }];
}

/** A typed place gets looked up for a pin, unless the address search already pinned it exactly. */
async function locateUnpinned(r: Partial<Reservation>, initial: Partial<Reservation>, type: ReservationType, picked: boolean, center: TripState["meta"]["center"]): Promise<Partial<Reservation>> {
  let geo: Partial<Reservation> = {};
  const addressChanged = r.address !== initial.address || r.title !== initial.title;
  // A result picked from the address search is already pinned exactly
  if (!picked && GEOCODE.includes(type) && (r.address || r.title) && (addressChanged || r.lat == null)) {
    try {
      const hit = await locateBooking(r.title, r.address, center);
      if (hit) geo = { lat: hit.lat, lng: hit.lng, address: hit.address };
    } catch {
      /* offline: save without a pin */
    }
  }
  return geo;
}

interface BookingSave {
  doc: Y.Doc;
  state: TripState;
  r: Partial<Reservation>;
  title: string;
  initial: Partial<Reservation>;
  type: ReservationType;
  who: Person[];
  copies0: Reservation[];
  geo: Partial<Reservation>;
}

/** Writes the booking to every traveller's copy, then tidies up travellers that were removed or renamed. */
function saveBookingCopies({ doc, state, r, title, initial, type, who, copies0, geo }: BookingSave) {
  // Shared details on every traveller's copy; their own confirmation #, cost and notes on each
  const { id: _id, createdAt: _c, traveler: _t, confirmation: _cf, cost: _co, costCurrency: _cc, notes: _n, ...shared } = r as Reservation;
  void _id, _c, _t, _cf, _co, _cc, _n;
  for (const p of who) {
    const own = copies0.find((o) => o.id === p.id);
    saveReservation(doc, { ...shared, ...geo, type, title, ...p, createdAt: own?.createdAt });
  }
  for (const o of copies0) if (!who.some((p) => p.id === o.id)) removeReservation(doc, o.id);
  // Printed name ("Mr Vishal Monteiro") set to a trip person: remember it, and fix the trip's
  // other bookings with that name too
  const people = state.meta.travelers ?? [];
  const newName = who.length === 1 ? who[0].traveler : undefined;
  if (copies0.length <= 1 && initial.traveler && newName && newName !== initial.traveler && !people.includes(initial.traveler) && people.includes(newName)) {
    const key = travelerKey(initial.traveler);
    updateMeta(doc, { travelerAliases: { ...(state.meta.travelerAliases ?? {}), [key]: newName } });
    for (const o of state.reservations) if (o.id !== r.id && o.traveler && travelerKey(o.traveler) === key) saveReservation(doc, { ...o, traveler: newName });
  }
}

function TextRow({ label, value, required = false, onChange }: { label: string; value?: string; required?: boolean; onChange: (v: string) => void }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-muted">{label}</span>
      <input required={required} value={value ?? ""} onChange={(e) => onChange(e.target.value)} className={inputCls} />
    </label>
  );
}

/** A date and a time side by side, for one event on a booking. */
function DateTimeRow({
  label,
  date,
  time,
  dateMin,
  timeNear,
  onDateChange,
  onTimeChange,
}: {
  label: string;
  date?: string;
  time?: string;
  dateMin?: string;
  timeNear?: string;
  onDateChange: (v: string | undefined) => void;
  onTimeChange: (v: string | undefined) => void;
}) {
  return (
    <div className="block space-y-1">
      <span className="text-xs text-muted">{label}</span>
      <div className="flex gap-2">
        <DateField value={date} onChange={onDateChange} min={dateMin} clearable placeholder="Date" className={`${inputCls} min-w-0 flex-1`} />
        <TimeField value={time} onChange={onTimeChange} near={timeNear} placeholder="Time" className={`${inputCls} !w-36 shrink-0`} />
      </div>
    </div>
  );
}

/** Chips for the trip's people (plus "Everyone"); any other name is typed into the box. */
function TravelerChips({ travelers, who, onToggle }: { travelers: string[]; who: Person[]; onToggle: (t: string | undefined) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {/* Chips for the trip's people instead of a native suggestion list; type any other name */}
      {[undefined, ...new Set([...travelers, ...who.map((p) => p.traveler).filter((t): t is string => !!t)])].map((t) => {
        const on = t === undefined ? who.length === 1 && !who[0].traveler : who.some((p) => p.traveler === t);
        return (
          <button
            key={t ?? "everyone"}
            type="button"
            onClick={() => onToggle(t)}
            className={`rounded-full px-3 py-1 text-[13px] font-semibold ${on ? "bg-accent text-on-accent" : "bg-surface-2 text-muted hover:text-fg"}`}
          >
            {t ?? "Everyone"}
          </button>
        );
      })}
      <input
        placeholder="Someone else? Type a name, press Enter"
        onKeyDown={(e) => {
          const v = (e.target as HTMLInputElement).value.trim();
          if (e.key !== "Enter" || !v) return;
          e.preventDefault();
          onToggle(v);
          (e.target as HTMLInputElement).value = "";
        }}
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (v && !who.some((p) => p.traveler === v)) onToggle(v);
          e.target.value = "";
        }}
        // Its own line, full width: squeezed in after the chips it was only a few letters wide
        className="w-full basis-full rounded-full border border-dashed border-line bg-transparent px-3 py-1.5 text-[13px] outline-none placeholder:text-muted/60 focus:border-accent focus:bg-surface-2"
      />
    </div>
  );
}

/** One traveller's own fields on a booking: confirmation #, cost and notes. */
function PersonFields({ p, multi, onPatch }: { p: Person; multi: boolean; onPatch: (patch: Partial<Person>) => void }) {
  return (
    <div className={multi ? "space-y-3 rounded-xl border border-line p-3" : "space-y-3"}>
      {multi && <p className="text-[12px] font-bold tracking-wide text-fg/80 uppercase">{p.traveler ?? "Everyone"}</p>}
      <label className="block space-y-1">
        <span className="text-xs text-muted">Confirmation #</span>
        <input value={p.confirmation ?? ""} onChange={(e) => onPatch({ confirmation: e.target.value })} className={inputCls} />
      </label>
      <label className="block space-y-1">
        <span className="text-xs text-muted">Cost (counts toward the budget)</span>
        <div className="flex gap-2">
          <input
            type="number"
            step="any"
            min="0"
            value={p.cost ?? ""}
            onChange={(e) => onPatch({ cost: e.target.value === "" ? undefined : Number(e.target.value) })}
            className={inputCls}
          />
          <CurrencySelect value={p.costCurrency ?? "CAD"} onChange={(c) => onPatch({ costCurrency: c })} className={`${inputCls} !w-auto`} />
        </div>
      </label>
      <label className="block space-y-1">
        <span className="text-xs text-muted">{multi ? "Notes (seat, bags…)" : "Notes"}</span>
        <RichField value={p.notes ?? ""} onCommit={(t) => onPatch({ notes: t })} placeholder="Seat, bags, anything else" className={`${inputCls} min-h-[4.5rem] text-[15px] leading-relaxed`} editClassName="focus:border-accent" />
      </label>
    </div>
  );
}

/** Small chips shown under a day heading for bookings touching that date. */
/**
 * Chips for the bookings touching a day, in the order they happen: by the time of *that* event
 * (a flight's arrival uses its arrival time). Check-outs open the day and check-ins close it
 * (you check in after the travel that gets you there), "staying at" comes first.
 */
export interface DayChip {
  r: Reservation;
  label: string;
  at: string;
  /** The event's clock time, when known (slots the chip between stops). */
  time?: string;
  /** What happens: "Departs", "Check-in"… (the card view shows it under the title). */
  verb: string;
  /** Clock time to show on the card (check-in/out included). */
  clock?: string;
  people?: number;
  /** Every traveller's copy of this booking (one card for all; their notes, e.g. seats, listed). */
  copies?: Reservation[];
}

export function dayChips(reservations: Reservation[], date: string) {
  // time: the event's real clock time, when known (used to slot the chip between stops)
  const chips: DayChip[] = [];
  for (const r of sortReservations(reservations)) {
    const s = r.startDate;
    const e = r.endDate;
    const t = (x?: string) => (x ? ` ${x}` : "");
    const at = (x?: string, fallback = "12:00") => x ?? fallback;
    switch (r.type) {
      case "flight":
      case "train":
        if (s === date) chips.push({ r, label: `${r.title} departs${t(r.startTime)}`, at: at(r.startTime), time: r.startTime, verb: "Departs", clock: r.startTime });
        if (e === date && e !== s) chips.push({ r, label: `${r.title} arrives${t(r.endTime)}`, at: at(r.endTime), time: r.endTime, verb: "Arrives", clock: r.endTime });
        break;
      case "lodging":
        if (s === date) chips.push({ r, label: `Check-in ${r.title}${t(r.startTime)}`, at: "~2" + at(r.startTime), verb: "Check-in", clock: r.startTime });
        else if (e === date) chips.push({ r, label: `Check-out ${r.title}${t(r.endTime)}`, at: "!" + at(r.endTime, "10:00"), verb: "Check-out", clock: r.endTime });
        else if (s && e && s < date && date < e) chips.push({ r, label: `Staying at ${r.title}`, at: "!", verb: "Staying" });
        break;
      case "car":
        if (s === date) chips.push({ r, label: `Pick up ${r.title}${t(r.startTime)}`, at: at(r.startTime), time: r.startTime, verb: "Pick up", clock: r.startTime });
        if (e === date && e !== s) chips.push({ r, label: `Drop off ${r.title}${t(r.endTime)}`, at: at(r.endTime), time: r.endTime, verb: "Drop off", clock: r.endTime });
        break;
      default:
        if (s === date) chips.push({ r, label: `${r.title}${t(r.startTime)}`, at: at(r.startTime), time: r.startTime, verb: r.type === "restaurant" ? "Reservation" : "Booking", clock: r.startTime });
    }
  }
  // "!" sorts before digits (morning hotel), "~" after them (evening check-in)
  // Real instants where time zones differ: a flight's own airports; other bookings that day use the
  // zone of the day's first flight airport (Tokyo 18:30 → Calgary 12:30 lands before Calgary 14:30 leaves)
  const db = airportsNow();
  const inst = new Map<(typeof chips)[number], number>();
  let dayZone: { tz?: string; lng: number } | undefined;
  for (const c of chips) {
    if (!["flight", "train", "car"].includes(c.r.type)) continue;
    const dep = c.r.startDate === date && !/ arrives| Drop off/.test(" " + c.label);
    const ms = travelInstant(c.r, dep ? "dep" : "arr");
    if (ms != null) inst.set(c, ms);
    const ends = c.r.type === "flight" && db ? flightAirports(c.r, db) : null;
    const here = ends ? ends[dep ? 0 : 1] : dep ? c.r.fromAt : c.r.toAt;
    if (here && !dayZone) dayZone = here;
  }
  if (dayZone) for (const c of chips) if (!inst.has(c) && !/^[!~]/.test(c.at)) inst.set(c, localToUtc(date, c.time ?? c.at, dayZone));
  const rank = (c: (typeof chips)[number]) => (c.at.startsWith("!") ? 0 : c.at.startsWith("~") ? 2 : 1);
  chips.sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const x = inst.get(a);
    const y = inst.get(b);
    if (x != null && y != null && x !== y) return x - y;
    return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; // plain code-point order (localeCompare ignores "!"/"~")
  });
  // One chip per booking when several travellers each have their own copy
  const merged: DayChip[] = [];
  const copies = new Map<string, Reservation[]>();
  for (const c of chips) copies.set(c.label, [...(copies.get(c.label) ?? []), c.r]);
  const seen = new Set<string>();
  for (const c of chips) {
    if (seen.has(c.label)) continue;
    seen.add(c.label);
    const all = copies.get(c.label)!;
    merged.push(all.length > 1 ? { ...c, label: `${c.label} · ${all.length} people`, people: all.length, copies: all } : { ...c, copies: all });
  }
  return merged;
}
