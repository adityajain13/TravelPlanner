import { useContext, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { PlanTimesContext, ReceiptButton, ReceiptFlow } from "./ReceiptFlow";
import { Menu } from "./Menu";
import { askConfirm } from "./ConfirmDialog";
import { CurrencySelect } from "./CurrencySelect";
import { BudgetCharts, CsvButton, exportBudgetCsv } from "./BudgetCharts";
import { createPortal } from "react-dom";
import { DateField } from "./DatePicker";
import type * as Y from "yjs";
import { ArrowLeft, ArrowRight, BedDouble, Camera, Car, ChevronDown, ChevronRight, Fuel, Image as ImageIcon, Landmark, Loader2, Pencil, Plane, Plus, Receipt, ShoppingBag, ShoppingCart, Ticket, TrainFront, Trash2, Users, Utensils, Wine, X } from "lucide-react";
import { ME, removeExpense, renameTraveler, saveExpense, saveReservation, updateItem, updateMeta, walletFor, walletsOf, type CostSplit, type Expense, type ExpenseCategory, type TripState, type Wallet } from "../lib/trips";
import { formatMoney, useConverter } from "../lib/fx";
import { API } from "../lib/api";
import { budgetLines, CATEGORIES, CATEGORY_LABEL, ledgerBetween, paymentsOf, settleUp, totals, travelersOf, walletRates, type Line, type Payment } from "../lib/budget";
import { PrepaidCards, WalletChips } from "./PrepaidCards";
import { daysBetween, formatShort, todayISO } from "../lib/dates";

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

export const CAT_ICON: Record<ExpenseCategory, React.ReactNode> = {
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

export function BudgetPanel({ doc, state, readOnly, tripId }: { doc: Y.Doc; state: TripState; readOnly: boolean; tripId?: string }) {
  const currency = state.meta.currency ?? "CAD";
  const fx = useConverter(currency);
  const travelers = travelersOf(state);
  const lines = useMemo(() => budgetLines(state, fx.convert), [state, fx]);
  const payments = useMemo(() => paymentsOf(state, fx.convert), [state, fx]);
  const cardRates = useMemo(() => walletRates(state, fx.convert), [state, fx]);
  const { total, unconverted } = totals(lines);
  const [editing, setEditing] = useState<Partial<Expense> | null>(null);
  const [linked, setLinked] = useState<Line | null>(null);

  return (
    <div className="space-y-6 px-2 py-4">
      <BudgetSummary doc={doc} readOnly={readOnly} budget={state.meta.budget} currency={currency} total={total} unconverted={unconverted} />

      <PrepaidCards doc={doc} state={state} readOnly={readOnly} convert={fx.convert} />

      <BudgetCharts lines={lines} state={state} currency={currency} />

      <TravelersAndSettle
        doc={doc}
        readOnly={readOnly}
        travelers={travelers}
        lines={lines}
        currency={currency}
        tripId={tripId}
        payments={payments}
        simplify={state.meta.simplifyDebts ?? true}
        startDate={state.meta.startDate}
        endDate={state.meta.endDate}
      />

      <ReceiptsSection doc={doc} state={state} readOnly={readOnly} lines={lines} travelers={travelers} currency={currency} />

      <ExpensesSection
        doc={doc}
        state={state}
        readOnly={readOnly}
        lines={lines}
        travelers={travelers}
        currency={currency}
        fetchedAt={fx.fetchedAt}
        onEdit={setEditing}
        onLink={setLinked}
      />

      {editing && <ExpenseForm doc={doc} travelers={travelers} initial={editing} wallets={walletsOf(state.meta)} cardRates={cardRates} tripCurrency={currency} onClose={() => setEditing(null)} />}
      {linked && (
        <ExpenseForm
          doc={doc}
          travelers={travelers}
          linked={linked}
          wallets={walletsOf(state.meta)}
          cardRates={cardRates}
          tripCurrency={currency}
          initial={{ title: linked.title, amount: linked.amount, currency: linked.currency, category: linked.category, paidBy: linked.paidBy, splitWith: linked.splitWith, date: linked.date, wallet: linked.item?.costWallet ?? linked.fromReservation?.costWallet }}
          onClose={() => setLinked(null)}
        />
      )}
    </div>
  );
}

/** Spent so far against the budget, and what's left. */
function BudgetSummary({
  doc,
  readOnly,
  budget,
  currency,
  total,
  unconverted,
}: {
  doc: Y.Doc;
  readOnly: boolean;
  budget?: number;
  currency: string;
  total: number;
  unconverted: number;
}) {
  const pct = budget ? Math.min(100, (total / budget) * 100) : 0;
  return (
    <section className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs tracking-wide text-muted uppercase">Spent</p>
          <p className="font-display text-3xl">{formatMoney(total, currency)}</p>
        </div>
        <div className="flex min-w-0 items-center gap-2 text-sm max-sm:w-full">
          <span className="text-muted">Budget</span>
          <input
            type="number"
            min="0"
            step="any"
            disabled={readOnly}
            key={budget}
            defaultValue={budget ?? ""}
            placeholder="—"
            onBlur={(e) => updateMeta(doc, { budget: e.target.value ? Number(e.target.value) : undefined })}
            className="w-24 min-w-0 rounded-md bg-surface-2 px-2 py-1 text-right outline-none max-sm:flex-1"
          />
          <CurrencySelect value={currency} disabled={readOnly} onChange={(c) => updateMeta(doc, { currency: c })} className="bg-surface-2 text-[14px]" />
        </div>
      </div>
      {budget ? (
        <div className="mt-3">
          <div className="h-2 overflow-hidden rounded-full bg-surface-2">
            <div className={`h-full rounded-full ${total > budget ? "bg-danger" : "bg-accent"}`} style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-xs text-muted">
            {total > budget ? `${formatMoney(total - budget, currency)} over budget` : `${formatMoney(budget - total, currency)} left`}
          </p>
        </div>
      ) : null}
      {unconverted > 0 && (
        <p className="mt-3 text-xs text-muted">
          {unconverted} expense{unconverted > 1 ? "s" : ""} not counted: no exchange rate yet (go online once).
        </p>
      )}
    </section>
  );
}

/** Who's splitting the costs, and what each person owes the others. Tap a name to rename them everywhere on the trip. */
function TravelersAndSettle({
  doc,
  readOnly,
  travelers,
  lines,
  currency,
  tripId,
  payments,
  simplify,
  startDate,
  endDate,
}: {
  doc: Y.Doc;
  readOnly: boolean;
  travelers: string[];
  lines: Line[];
  currency: string;
  tripId?: string;
  payments: Payment[];
  simplify: boolean;
  startDate: string;
  endDate: string;
}) {
  const [newTraveler, setNewTraveler] = useState("");
  // The name being renamed: `to` is what's typed; `taken` = that name is already on the trip
  const [renaming, setRenaming] = useState<{ from: string; to: string; taken: boolean } | null>(null);
  // Set once a rename is saved or cancelled, so the blur that follows the Enter/Escape doesn't act again
  const settled = useRef(false);
  const settle = useMemo(() => settleUp(lines, travelers, payments, simplify), [lines, travelers, payments, simplify]);
  // The transfer whose reasons are showing ("from>to")
  const [openKey, setOpenKey] = useState<string | null>(null);
  // The transfer being marked paid ("from>to"), and whether a payment between anyone is being recorded
  const [payingKey, setPayingKey] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);

  const startRename = (from: string) => {
    settled.current = false;
    setRenaming({ from, to: from, taken: false });
  };
  const finish = () => {
    settled.current = true;
    setRenaming(null);
  };
  const save = () => {
    if (!renaming || settled.current) return;
    const to = renaming.to.trim();
    if (!to || to === renaming.from) return finish();
    if (travelers.includes(to)) return setRenaming({ ...renaming, taken: true });
    if (renameTraveler(doc, renaming.from, to, ME, tripId)) finish();
    else setRenaming({ ...renaming, taken: true });
  };

  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 font-display text-lg">
        <Users className="size-4 text-muted" /> Splitting with
      </h3>
      <div className="flex flex-wrap items-center gap-2">
        {travelers.map((t, i) =>
          renaming?.from === t ? (
            <input
              key={t}
              autoFocus
              aria-label={`Rename ${t}`}
              aria-invalid={renaming.taken || undefined}
              value={renaming.to}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setRenaming({ ...renaming, to: e.target.value, taken: false })}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  save();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  finish();
                }
              }}
              onBlur={save}
              style={{ width: `${Math.max(6, renaming.to.length + 2)}ch` }}
              className={`rounded-full bg-surface-2 px-3 py-1 text-sm outline-none ring-1 ${renaming.taken ? "ring-danger" : "ring-accent"}`}
            />
          ) : (
            <span key={t} className="group flex items-center gap-1 rounded-full bg-surface-2 px-3 py-1 text-sm">
              {readOnly ? (
                t
              ) : (
                <button type="button" onClick={() => startRename(t)} title="Rename" aria-label={`Rename ${t}`} className="flex items-center gap-1.5 outline-none">
                  {t}
                  <Pencil className="size-3 text-muted opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100" />
                </button>
              )}
              {!readOnly && travelers.length > 1 && i > 0 && (
                <button onClick={() => updateMeta(doc, { travelers: travelers.filter((x) => x !== t) })} className="text-muted hover:text-danger" aria-label={`Remove ${t}`}>
                  <X className="size-3.5" />
                </button>
              )}
            </span>
          ),
        )}
        {!readOnly && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const n = newTraveler.trim();
              if (n && !travelers.includes(n)) updateMeta(doc, { travelers: [...travelers, n] });
              setNewTraveler("");
            }}
          >
            <input value={newTraveler} onChange={(e) => setNewTraveler(e.target.value)} placeholder="+ Add person" className="w-28 rounded-full bg-transparent px-3 py-1 text-sm outline-none focus:bg-surface-2" />
          </form>
        )}
      </div>
      {travelers.length > 1 && (
        <div className="mt-3 rounded-xl border border-line p-3 text-sm">
          {travelers.length > 2 && (
            <div className="mb-3 flex items-center gap-3 border-b border-line pb-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Simplify debts</p>
                <p className="text-[12.5px] text-muted">Fewest payments; money can pass through someone else</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={simplify}
                aria-label="Simplify debts"
                disabled={readOnly}
                onClick={() => updateMeta(doc, { simplifyDebts: !simplify })}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${simplify ? "bg-accent" : "bg-surface-2 ring-1 ring-line"}`}
              >
                <span className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-bg shadow transition-transform ${simplify ? "translate-x-5" : ""}`} />
              </button>
            </div>
          )}
          {settle.transfers.length === 0 ? (
            <p className="text-muted">All square.</p>
          ) : (
            <ul className="space-y-1">
              {settle.transfers.map((t) => {
                const key = `${t.from}>${t.to}`;
                const open = openKey === key;
                const paying = payingKey === key;
                return (
                  <li key={key}>
                    <div className="flex items-center gap-2">
                      <button type="button" aria-expanded={open} onClick={() => setOpenKey(open ? null : key)} className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left">
                        <span className="min-w-0">
                          {t.from} <ArrowRight className="inline size-3.5 text-muted" /> {t.to}
                        </span>
                        <span className="ml-auto font-semibold whitespace-nowrap tabular-nums">{formatMoney(t.amount, currency)}</span>
                        <ChevronDown className={`size-4 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
                      </button>
                      {!readOnly && (
                        <button
                          type="button"
                          aria-expanded={paying}
                          onClick={() => setPayingKey(paying ? null : key)}
                          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${paying ? "bg-accent text-on-accent" : "bg-surface-2 hover:text-accent"}`}
                        >
                          Mark paid
                        </button>
                      )}
                    </div>
                    {open && <TransferLedger from={t.from} to={t.to} amount={t.amount} lines={lines} currency={currency} payments={payments} />}
                    {paying && (
                      <PaymentForm
                        doc={doc}
                        from={t.from}
                        to={t.to}
                        amount={t.amount}
                        currency={currency}
                        startDate={startDate}
                        endDate={endDate}
                        onClose={() => setPayingKey(null)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {!readOnly && (
            <div className={settle.transfers.length ? "mt-3 border-t border-line pt-3" : undefined}>
              {recording ? (
                <PaymentForm travelers={travelers} currency={currency} startDate={startDate} endDate={endDate} onClose={() => setRecording(false)} doc={doc} />
              ) : (
                <button type="button" onClick={() => setRecording(true)} className="flex items-center gap-1.5 text-sm font-semibold text-accent">
                  <Plus className="size-3.5" /> Record a payment
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {payments.length > 0 && <PaymentsList doc={doc} payments={payments} readOnly={readOnly} currency={currency} />}
    </section>
  );
}

const PAYMENT_METHODS = ["Cash", "e-Transfer", "Card", "Other"];

/**
 * Records a payment from one traveler to another, in the trip currency. `from`/`to` are fixed when
 * marking a suggested transfer paid; otherwise they're picked from the people chips.
 */
function PaymentForm({
  doc,
  travelers,
  from,
  to,
  amount,
  currency,
  startDate,
  endDate,
  onClose,
}: {
  doc: Y.Doc;
  travelers?: string[];
  from?: string;
  to?: string;
  amount?: number;
  currency: string;
  startDate: string;
  endDate: string;
  onClose: () => void;
}) {
  const fixed = from !== undefined && to !== undefined;
  const [payer, setPayer] = useState<string | undefined>(from);
  const [payee, setPayee] = useState<string | undefined>(to);
  const [value, setValue] = useState(amount != null ? String(Math.round(amount * 100) / 100) : "");
  const today = todayISO();
  const [date, setDate] = useState<string | undefined>(today >= startDate && today <= endDate ? today : endDate);
  const [method, setMethod] = useState<string | undefined>();
  const n = Number(value);
  const ok = !!payer && !!payee && payer !== payee && n > 0 && !!date;

  const save = () => {
    if (!ok) return;
    saveExpense(doc, {
      kind: "payment",
      title: `${payer} paid ${payee}`,
      amount: n,
      currency,
      category: "other",
      date,
      paidBy: payer,
      splitWith: [payee!],
      notes: method,
    });
    onClose();
  };

  const chips = (label: string, value: string | undefined, other: string | undefined, set: (v: string) => void) => (
    <div className="flex items-start gap-2">
      <span className="w-12 shrink-0 pt-1 text-muted">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {(travelers ?? []).map((t) => (
          <button
            type="button"
            key={t}
            aria-pressed={value === t}
            disabled={t === other}
            onClick={() => set(t)}
            className={`rounded-full px-3 py-1 text-xs font-semibold disabled:opacity-40 ${value === t ? "bg-accent text-on-accent" : "bg-surface text-fg ring-1 ring-line"}`}
          >
            {t}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="mt-2 space-y-3 rounded-xl bg-surface-2 p-3 text-[13px]"
    >
      {fixed ? (
        <p className="font-semibold">
          {from} <ArrowRight className="inline size-3.5 text-muted" /> {to}
        </p>
      ) : (
        <>
          {chips("From", payer, payee, setPayer)}
          {chips("To", payee, payer, setPayee)}
        </>
      )}
      <div className="flex items-center gap-2">
        <span className="w-12 shrink-0 text-muted">Amount</span>
        <input
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          aria-label="Amount"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="w-28 min-w-0 rounded-md bg-surface px-2 py-1.5 text-right tabular-nums outline-none ring-1 ring-line focus:ring-accent"
        />
        <span className="text-muted">{currency}</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="w-12 shrink-0 text-muted">Date</span>
        <DateField value={date} onChange={setDate} className="bg-surface text-[13px]" />
      </div>
      <div className="flex items-start gap-2">
        <span className="w-12 shrink-0 pt-1 text-muted">How</span>
        <div className="flex flex-wrap gap-1.5">
          {PAYMENT_METHODS.map((m) => (
            <button
              type="button"
              key={m}
              aria-pressed={method === m}
              onClick={() => setMethod(method === m ? undefined : m)}
              className={`rounded-full px-3 py-1 text-xs font-semibold ${method === m ? "bg-accent text-on-accent" : "bg-surface text-fg ring-1 ring-line"}`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-full px-3 py-1.5 text-xs font-semibold text-muted">
          Cancel
        </button>
        <button type="submit" disabled={!ok} className="rounded-full bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent disabled:opacity-40">
          Save
        </button>
      </div>
    </form>
  );
}

/** Payments already made between travelers, under the settle-up box; foldable like the other lists. */
function PaymentsList({ doc, payments, readOnly, currency }: { doc: Y.Doc; payments: Payment[]; readOnly: boolean; currency: string }) {
  const [folded, toggle] = useFolded("payments");
  return (
    <div className="mt-3">
      <h3 className="mb-2">
        <FoldHeading title="Payments" count={payments.length} folded={folded} onToggle={toggle} />
      </h3>
      {folded ? null : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {payments.map((p) => (
            <li key={p.id} className="group flex items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{p.title}</p>
                <p className="text-xs text-muted">{[p.date && formatShort(p.date), p.notes].filter(Boolean).join(" · ") || "Payment"}</p>
              </div>
              <span className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums">{formatMoney(p.amount, currency)}</span>
              {!readOnly && (
                <button
                  type="button"
                  onClick={async () => (await askConfirm({ title: "Delete this payment?", body: "The balances go back to how they were before it." })) && removeExpense(doc, p.id)}
                  className="grid size-7 shrink-0 place-items-center rounded-md text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-danger max-md:opacity-100"
                  title="Delete"
                  aria-label={`Delete payment ${p.title}`}
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Why `from` owes `to`: each shared cost between the two, payments between them, and what's evened out through other people. */
function TransferLedger({ from, to, amount, lines, currency, payments }: { from: string; to: string; amount: number; lines: Line[]; currency: string; payments: Payment[] }) {
  const ledger = useMemo(() => ledgerBetween(lines, from, to, payments), [lines, from, to, payments]);
  const via = amount - ledger.direct;
  const signed = (n: number) => `${n < 0 ? "−" : "+"}${formatMoney(Math.abs(n), currency)}`;
  return (
    <div className="mt-1.5 mb-2 ml-1 border-l border-line pl-3 text-[13px]">
      {ledger.rows.length === 0 ? (
        <p className="text-muted">No shared costs or payments between them.</p>
      ) : (
        <ul className="space-y-2">
          {ledger.rows.map((r, i) =>
            r.payment ? (
              <li key={`pay:${r.payment.id}`} className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate">{r.payment.title}</p>
                  <p className="text-[12px] text-muted">{["Payment", r.payment.date && formatShort(r.payment.date), r.payment.notes].filter(Boolean).join(" · ")}</p>
                </div>
                <span className={`shrink-0 whitespace-nowrap tabular-nums ${r.amount < 0 ? "text-muted" : ""}`}>{signed(r.amount)}</span>
              </li>
            ) : (
              <li key={`${r.line?.id}:${i}`} className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate">{r.title}</p>
                  <p className="text-[12px] text-muted">
                    {r.paidBy} paid · {r.amount > 0 ? from : to}'s share
                  </p>
                  {r.items && (
                    <p className="mt-0.5 text-[12px] text-muted">
                      {r.items.map((it) => `${it.name} · ${formatMoney(it.amount, currency)}`).join("  ·  ")}
                    </p>
                  )}
                </div>
                <span className={`shrink-0 whitespace-nowrap tabular-nums ${r.amount < 0 ? "text-muted" : ""}`}>{signed(r.amount)}</span>
              </li>
            ),
          )}
        </ul>
      )}
      <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-line pt-2 font-semibold">
        <span>Total between them</span>
        <span className="whitespace-nowrap tabular-nums">{ledger.direct < 0 ? "−" : ""}{formatMoney(Math.abs(ledger.direct), currency)}</span>
      </div>
      {Math.abs(via) > 0.5 && <p className="mt-1 text-[12px] text-muted">Evened out through other people: {signed(via)}</p>}
    </div>
  );
}

/** Receipts (meals, convenience stores…) are listed on their own, apart from the bigger costs. */
/** A Budget section heading that folds its list away; remembered on this device. */
function useFolded(name: string): [boolean, () => void] {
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

function FoldHeading({ title, count, folded, onToggle }: { title: string; count: number; folded: boolean; onToggle: () => void }) {
  return (
    <button onClick={onToggle} aria-expanded={!folded} className="flex items-center gap-1.5 font-display text-lg hover:text-accent">
      <ChevronDown className={`size-4 text-muted transition-transform ${folded ? "-rotate-90" : ""}`} />
      {title}
      {count > 0 && <span className="font-sans text-[13px] font-semibold text-muted">· {count}</span>}
    </button>
  );
}

function ReceiptsSection({ doc, state, readOnly, lines, travelers, currency }: { doc: Y.Doc; state: TripState; readOnly: boolean; lines: Line[]; travelers: string[]; currency: string }) {
  const [receipt, setReceipt] = useState<{ file?: File; expense?: Expense } | null>(null);
  const receipts = lines.filter((l) => l.expense?.kind === "receipt");
  const [folded, toggle] = useFolded("receipts");
  const planTimes = useContext(PlanTimesContext);
  // In trip order: by day, then by when that stop or booking happens in the plan (pin number to break
  // ties); a receipt not linked to anything goes by when it was added
  const pinOf = (e: Expense) => planTimes.get(e.itemId ?? `res:${e.resId}`);
  const minutes = (e: Expense) => {
    const t = pinOf(e)?.start;
    if (t) return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const d = new Date(e.createdAt ?? 0);
    return d.getHours() * 60 + d.getMinutes();
  };
  const days = new Map<string, Line[]>();
  for (const l of [...receipts].sort(
    (a, b) =>
      (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
      minutes(a.expense!) - minutes(b.expense!) ||
      (Number(pinOf(a.expense!)?.label) || 999) - (Number(pinOf(b.expense!)?.label) || 999),
  )) {
    const k = l.date ?? "";
    days.set(k, [...(days.get(k) ?? []), l]);
  }
  const dayNo = (d: string) => daysBetween(state.meta.startDate, state.meta.endDate).indexOf(d) + 1;
  return (
    <>
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3>
            <FoldHeading title="Receipts" count={receipts.length} folded={folded} onToggle={toggle} />
          </h3>
          {!readOnly && (
            <ReceiptButton onFile={(file) => setReceipt({ file })} className="ml-auto flex items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent">
              <Camera className="size-3.5" /> Scan receipt
            </ReceiptButton>
          )}
        </div>
        {folded ? null : receipts.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">Meals, snacks, convenience stores: snap the receipt and it's itemized, matched to the stop and split.</p>
        ) : (
          <div className="space-y-3">
            {[...days].map(([d, ls]) => (
              <div key={d}>
                <div className="mb-1 flex items-baseline justify-between px-1 text-[12px] font-semibold tracking-wide text-muted uppercase">
                  <span>{d ? `${dayNo(d) > 0 ? `Day ${dayNo(d)} · ` : ""}${formatShort(d)}` : "No date"}</span>
                  <span className="tabular-nums normal-case">{formatMoney(ls.reduce((n, l) => n + (l.converted ?? 0), 0), currency)}</span>
                </div>
                <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                  {ls.map((l) => (
                    <ReceiptRow
                      key={l.id}
                      line={l}
                      pin={pinOf(l.expense!)?.label}
                      items={state.items}
                      reservations={state.reservations}
                      travelers={travelers}
                      currency={currency}
                      readOnly={readOnly}
                      doc={doc}
                      onOpen={(expense) => setReceipt({ expense })}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
      {receipt && <ReceiptFlow doc={doc} state={state} file={receipt.file} expense={receipt.expense} onClose={() => setReceipt(null)} />}
    </>
  );
}

function ReceiptRow({
  line,
  pin,
  items,
  reservations,
  travelers,
  currency,
  readOnly,
  doc,
  onOpen,
}: {
  line: Line;
  /** The linked stop's or booking's pin number that day */
  pin?: string;
  items: TripState["items"];
  reservations: TripState["reservations"];
  travelers: string[];
  currency: string;
  readOnly: boolean;
  doc: Y.Doc;
  onOpen: (e: Expense) => void;
}) {
  const e = line.expense!;
  const stop = e.itemId ? items.find((i) => i.id === e.itemId) : undefined;
  const booking = e.resId ? reservations.find((r) => r.id === e.resId) : undefined;
  const split = e.receipt?.split === "items" ? "by item" : e.receipt?.split === "payer" ? `${line.paidBy} only` : line.splitWith.length < travelers.length ? `split ${line.splitWith.length} ways` : travelers.length > 1 ? "split evenly" : "";
  const [photoOpen, setPhotoOpen] = useState(false);
  return (
    <>
    <li className="group flex items-center gap-3 px-3 py-2.5">
      <button onClick={() => !readOnly && onOpen(e)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="grid size-8 shrink-0 place-items-center rounded-full [&>svg]:size-4" style={{ background: `${CAT_COLOR[line.category]}26`, color: CAT_COLOR[line.category] }}>
          {CAT_ICON[line.category]}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{line.title}</span>
          <span className="block truncate text-xs text-muted">
            {[pin && (stop || booking) ? `${pin} · ${stop?.name ?? booking?.title}` : (stop?.name ?? booking?.title), e.receipt?.items.length ? `${e.receipt.items.length} items` : "", line.walletName, travelers.length > 1 && `${line.paidBy} paid`, split].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="text-right">
          <span className="block text-sm tabular-nums">{line.converted != null ? formatMoney(line.converted, currency) : "—"}</span>
          {line.currency !== currency && <span className="block text-xs text-muted tabular-nums">{formatMoney(line.amount, line.currency)}{line.expense?.charged != null && " · card"}</span>}
        </span>
      </button>
      {e.receipt?.photoId && (
        <button onClick={() => setPhotoOpen(true)} className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:text-fg" title="View receipt photo" aria-label="View receipt photo">
          <ImageIcon className="size-3.5" />
        </button>
      )}
      {!readOnly && (
        <button
          onClick={async () => (await askConfirm({ title: `Delete ${line.title}?`, body: "It leaves the budget and the split." })) && removeExpense(doc, line.id)}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-danger max-md:opacity-100"
          title="Delete"
        >
          <Trash2 className="size-3.5" />
        </button>
      )}
    </li>
    {photoOpen && e.receipt?.photoId && <ReceiptPhoto photoId={e.receipt.photoId} onClose={() => setPhotoOpen(false)} />}
    </>
  );
}

/** A scanned receipt's photo, full size in a modal (the server only serves it to people who can open the trip). */
function ReceiptPhoto({ photoId, onClose }: { photoId: string; onClose: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[100] grid grid-cols-[minmax(0,1fr)] place-items-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Receipt photo" onClick={(e) => e.stopPropagation()} className="relative max-w-2xl">
        <button onClick={onClose} className="absolute top-2 right-2 z-10 grid size-9 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80" aria-label="Close">
          <X className="size-4" />
        </button>
        {!loaded && !failed && <Loader2 className="mx-auto my-16 size-6 animate-spin text-accent" />}
        {failed && <p className="rounded-xl bg-surface p-6 text-center text-[14px] text-muted">Couldn't load the photo.</p>}
        <img src={`${API}/receipts/photo/${photoId}`} alt="Receipt" onLoad={() => setLoaded(true)} onError={() => setFailed(true)} className={`max-h-[80vh] w-auto rounded-xl ${loaded ? "" : "hidden"}`} />
      </div>
    </div>,
    document.body,
  );
}

/** Every cost that isn't a receipt, with the add button and the CSV export. */
function ExpensesSection({
  doc,
  state,
  readOnly,
  lines,
  travelers,
  currency,
  fetchedAt,
  onEdit,
  onLink,
}: {
  doc: Y.Doc;
  state: TripState;
  readOnly: boolean;
  lines: Line[];
  travelers: string[];
  currency: string;
  fetchedAt?: ReturnType<typeof useConverter>["fetchedAt"];
  onEdit: (e: Partial<Expense>) => void;
  onLink: (l: Line) => void;
}) {
  const bigLines = lines.filter((l) => l.expense?.kind !== "receipt");
  const [folded, toggle] = useFolded("expenses");
  // By day like the receipts (trip days first, undated last), then in the order they were added
  const byDay = new Map<string, Line[]>();
  for (const l of [...bigLines].sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || (a.expense?.createdAt ?? 0) - (b.expense?.createdAt ?? 0))) {
    const k = l.date ?? "";
    byDay.set(k, [...(byDay.get(k) ?? []), l]);
  }
  const dayNo = (d: string) => daysBetween(state.meta.startDate, state.meta.endDate).indexOf(d) + 1;
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3>
          <FoldHeading title="Expenses" count={bigLines.length} folded={folded} onToggle={toggle} />
        </h3>
        <div className="ml-auto flex items-center gap-2">
          {lines.length > 0 && <CsvButton onClick={() => exportBudgetCsv(lines, state, currency)} />}
          {!readOnly && (
            <button
              onClick={() => onEdit({ currency, category: "food", date: todayISO() >= state.meta.startDate && todayISO() <= state.meta.endDate ? todayISO() : state.meta.startDate, paidBy: travelers[0] })}
              className="flex items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent"
            >
              <Plus className="size-3.5" /> Add expense
            </button>
          )}
        </div>
      </div>
      {folded ? null : bigLines.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">No expenses yet. Reservation costs show up here automatically.</p>
      ) : (
        <div className="space-y-3">
          {[...byDay].map(([d, ls]) => (
            <div key={d}>
              <div className="mb-1 flex items-baseline justify-between px-1 text-[12px] font-semibold tracking-wide text-muted uppercase">
                <span>{d ? `${dayNo(d) > 0 ? `Day ${dayNo(d)} · ` : ""}${formatShort(d)}` : "No date"}</span>
                <span className="tabular-nums normal-case">{formatMoney(ls.reduce((n, l) => n + (l.converted ?? 0), 0), currency)}</span>
              </div>
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                {ls.map((l) => (
                  <ExpenseRow key={l.id} line={l} currency={currency} travelers={travelers} readOnly={readOnly} doc={doc} onEdit={onEdit} onLink={onLink} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {fetchedAt && <p className="mt-2 text-[10px] text-muted/70">Rates: European Central Bank via Frankfurter, {new Date(fetchedAt).toLocaleDateString()}</p>}
    </section>
  );
}

function ExpenseRow({
  line,
  currency,
  travelers,
  readOnly,
  doc,
  onEdit,
  onLink,
}: {
  line: Line;
  currency: string;
  travelers: string[];
  readOnly: boolean;
  doc: Y.Doc;
  onEdit: (e: Partial<Expense>) => void;
  onLink: (l: Line) => void;
}) {
  return (
    <li className="group flex items-center gap-3 px-3 py-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-full [&>svg]:size-4" style={{ background: `${CAT_COLOR[line.category]}26`, color: CAT_COLOR[line.category] }}>
        {CAT_ICON[line.category]}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{line.title}</p>
        <p className="text-xs text-muted">
          {[CATEGORY_LABEL[line.category], line.walletName, travelers.length > 1 && `${line.paidBy} paid`, line.fromReservation && "from reservation", line.fromItem && "from itinerary"]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <div className="text-right">
        <p className="text-sm tabular-nums">{line.converted != null ? formatMoney(line.converted, currency) : "—"}</p>
        {line.currency !== currency && <p className="text-xs text-muted tabular-nums">{formatMoney(line.amount, line.currency)}{line.expense?.charged != null && " · card"}</p>}
      </div>
      {!readOnly && !line.expense && (
        <div className="flex w-[60px] shrink-0 justify-end opacity-0 transition-opacity group-hover:opacity-100 max-md:opacity-100">
          <button onClick={() => onLink(line)} className="grid size-7 place-items-center rounded-md text-muted hover:text-fg" title="Category and split">
            <Pencil className="size-3.5" />
          </button>
        </div>
      )}
      {!readOnly && line.expense && (
        <div className="flex w-[60px] shrink-0 justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 max-md:opacity-100">
          <button onClick={() => onEdit(line.expense!)} className="grid size-7 place-items-center rounded-md text-muted hover:text-fg" title="Edit">
            <Pencil className="size-3.5" />
          </button>
          <button onClick={() => removeExpense(doc, line.id)} className="grid size-7 place-items-center rounded-md text-muted hover:text-danger" title="Delete">
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}
    </li>
  );
}

type SplitMode = "everyone" | "individuals" | "none";
const BOX = "rounded-2xl border border-line bg-bg";

/**
 * Wanderlog-style expense editor: amount + currency, category grid, description, paid by,
 * split (everyone or chosen people, with the per-person share), date. People can be added
 * right here. For a cost that lives on a stop or reservation (`linked`), the amount is edited
 * there; this sets its category and split.
 */
export function ExpenseForm({
  doc,
  travelers,
  initial,
  linked,
  wallets = [],
  cardRates,
  tripCurrency,
  onClose,
}: {
  doc: Y.Doc;
  travelers: string[];
  initial: Partial<Expense>;
  linked?: Line;
  /** The trip's prepaid cards (not for a stop's or reservation's cost). */
  wallets?: Wallet[];
  /** Trip currency per unit of each card's currency. */
  cardRates?: Map<string, number>;
  tripCurrency?: string;
  onClose: () => void;
}) {
  // An expense saved before card ids existed names its card: point it at the card's id so the chip shows as picked
  const [e, setE] = useState<Partial<Expense>>({ splitWith: travelers, ...initial, wallet: walletFor({ wallets }, initial.wallet)?.id });
  const [view, setView] = useState<"form" | "category">("form");
  const [people, setPeople] = useState(travelers);
  const set = (p: Partial<Expense>) => setE((x) => ({ ...x, ...p }));
  const split = (e.splitWith?.length ? e.splitWith : people).filter((t) => people.includes(t));
  const everyone = split.length === people.length;
  const [mode, setMode] = useState<SplitMode>(everyone ? "everyone" : split.length === 1 && split[0] === (initial.paidBy ?? travelers[0]) ? "none" : "individuals");
  const cat = (e.category ?? "other") as ExpenseCategory;
  const per = e.amount && split.length ? e.amount / split.length : 0;
  const payer = e.paidBy ?? people[0];
  // A card pays in its own currency, and whoever owns it is the payer
  const card = walletFor({ wallets }, e.wallet);
  const cardRate = card ? cardRates?.get(card.id) : undefined;
  const pickCard = (w?: Wallet) => set(w ? { wallet: w.id, paidBy: w.owner, currency: w.currency, ...(mode === "none" ? { splitWith: [w.owner] } : {}) } : { wallet: undefined });

  const save = () => {
    const splitWith = everyone ? undefined : split;
    if (linked) {
      const patch: CostSplit = { costCategory: cat, costPaidBy: e.paidBy, costSplit: splitWith, costWallet: e.wallet };
      if (linked.item) updateItem(doc, linked.item.id, { ...patch, cost: e.amount, costCurrency: e.currency });
      else if (linked.fromReservation) saveReservation(doc, { ...linked.fromReservation, ...patch, cost: e.amount, costCurrency: e.currency });
      return onClose();
    }
    if (!e.title?.trim() || !e.amount) return;
    saveExpense(doc, { ...(e as Expense), category: cat, title: e.title.trim(), splitWith });
    onClose();
  };

  const remove = async () => (await askConfirm({ title: "Delete this expense?", body: "It's removed from the budget and the split." })) && (removeExpense(doc, initial.id!), onClose());

  return createPortal(
    <div className="fixed inset-0 z-[100] grid grid-cols-[minmax(0,1fr)] place-items-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div onClick={(ev) => ev.stopPropagation()} className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl border border-line bg-surface p-6 shadow-2xl">
        <button type="button" onClick={onClose} className="absolute top-4 right-4 grid size-9 place-items-center rounded-full border border-line text-muted hover:text-fg" aria-label="Close">
          <X className="size-4" />
        </button>

        {view === "category" ? (
          <CategoryStep cat={cat} onPick={(c) => (set({ category: c }), setView("form"))} onBack={() => setView("form")} />
        ) : (
          <form onSubmit={(ev) => (ev.preventDefault(), save())} className="space-y-3">
            <h2 className="pr-10 text-center font-display text-[24px]">{linked ? "Cost details" : initial.id ? "Edit expense" : "Add expense"}</h2>

            <AmountRow currency={e.currency ?? "CAD"} amount={e.amount} autoFocus={!linked && !initial.id} set={set} />

            <button type="button" onClick={() => setView("category")} className={`${BOX} flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] hover:border-accent/50`}>
              <span className="[&>svg]:size-5" style={{ color: CAT_COLOR[cat] }}>
                {CAT_ICON[cat]}
              </span>
              <span className="flex-1">{CATEGORY_LABEL[cat]}</span>
              <ChevronRight className="size-4 text-muted" />
            </button>

            <DescriptionField title={e.title} linked={!!linked} set={set} />

            {wallets.length > 0 && (
              <div className={`${BOX} px-4 py-3`}>
                <p className="mb-2 text-[15px] font-bold">Paid with</p>
                <WalletChips wallets={wallets} value={e.wallet} onPick={pickCard} />
                {card && cardRate != null && !!e.amount && e.currency === card.currency && tripCurrency && (
                  <p className="mt-2 text-[12px] text-muted tabular-nums">About {formatMoney(e.amount * cardRate, tripCurrency)} at the card's rate</p>
                )}
              </div>
            )}

            <PaidByRow
              payer={payer}
              people={people}
              onPick={(t) => set({ paidBy: t, ...(mode === "none" ? { splitWith: [t] } : {}) })}
              card={card?.name}
            />

            <SplitBlock
              doc={doc}
              mode={mode}
              setMode={setMode}
              people={people}
              setPeople={setPeople}
              split={split}
              per={per}
              currency={e.currency ?? "CAD"}
              payer={payer}
              set={set}
            />

            {!linked && <DateRow date={e.date} set={set} />}

            <div className="flex justify-center gap-2 pt-2">
              {initial.id && !linked && (
                <button
                  type="button"
                  onClick={remove}
                  className="flex items-center gap-2 rounded-full border border-line px-5 py-2.5 text-[15px] font-bold text-muted hover:text-danger"
                >
                  <Trash2 className="size-4" /> Delete
                </button>
              )}
              <button disabled={!linked && (!e.title?.trim() || !e.amount)} className="rounded-full bg-accent px-8 py-2.5 text-[15px] font-bold text-on-accent">Save</button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The category grid, shown in place of the form. */
function CategoryStep({ cat, onPick, onBack }: { cat: ExpenseCategory; onPick: (c: ExpenseCategory) => void; onBack: () => void }) {
  return (
    <>
      <div className="mb-5 flex items-center gap-3 pr-10">
        <button onClick={onBack} className="grid size-8 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg" aria-label="Back">
          <ArrowLeft className="size-4" />
        </button>
        <h2 className="font-display text-[24px]">Select category</h2>
      </div>
      <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
        {CATEGORIES.map((c) => (
          <button
            key={c}
            onClick={() => onPick(c)}
            className={`flex flex-col items-center gap-2 rounded-2xl border px-2 py-3.5 text-[13px] font-semibold transition-colors [&>svg]:size-5 ${
              c === cat ? "border-accent bg-accent/10 text-fg" : "border-line bg-bg text-muted hover:border-line hover:text-fg"
            }`}
          >
            <span style={{ color: CAT_COLOR[c] }}>{CAT_ICON[c]}</span>
            {CATEGORY_LABEL[c]}
          </button>
        ))}
      </div>
    </>
  );
}

function AmountRow({ currency, amount, autoFocus, set }: { currency: string; amount?: number; autoFocus: boolean; set: (p: Partial<Expense>) => void }) {
  return (
    <div className={`${BOX} flex items-center gap-2 px-3 py-2.5`}>
      <CurrencySelect value={currency} onChange={(c) => set({ currency: c })} className="bg-surface-2 text-[14px]" />
      <input
        required
        type="number"
        inputMode="decimal"
        step="any"
        min="0"
        autoFocus={autoFocus}
        placeholder="0.00"
        value={amount ?? ""}
        onChange={(ev) => set({ amount: ev.target.value === "" ? undefined : Number(ev.target.value) })}
        className="min-w-0 flex-1 bg-transparent text-[22px] font-bold outline-none placeholder:text-muted/50 disabled:opacity-80"
      />
    </div>
  );
}

function DescriptionField({ title, linked, set }: { title?: string; linked: boolean; set: (p: Partial<Expense>) => void }) {
  return (
    <label className={`${BOX} block px-4 py-2.5`}>
      <span className="text-[12px] font-bold text-muted">Description</span>
      <textarea
        required={!linked}
        disabled={linked}
        rows={1}
        value={title ?? ""}
        onChange={(ev) => set({ title: ev.target.value })}
        placeholder="What was it?"
        className="block w-full resize-none bg-transparent text-[15px] outline-none placeholder:text-muted/50 disabled:opacity-80 [field-sizing:content]"
      />
    </label>
  );
}

function PaidByRow({ payer, people, onPick, card }: { payer: string; people: string[]; onPick: (t: string) => void; card?: string }) {
  // Paid with a prepaid card: the card's owner pays, so there's nothing to pick
  if (card)
    return (
      <div className={`${BOX} flex items-center justify-between gap-3 px-4 py-3`}>
        <span className="text-[15px] font-bold">Paid by</span>
        <span className="flex items-center gap-2 text-[15px]">
          <Avatar name={payer} /> {payer} <span className="text-[13px] text-muted">· {card} card</span>
        </span>
      </div>
    );
  return (
    <div className={`${BOX} flex items-center justify-between gap-3 px-4 py-3`}>
      <span className="text-[15px] font-bold">Paid by</span>
      <Menu
        label={
          <>
            <Avatar name={payer} /> {payer}
          </>
        }
        options={people.map((t) => ({ key: t, label: t, icon: <Avatar name={t} />, on: payer === t }))}
        onPick={onPick}
      />
    </div>
  );
}

/** Who shares the cost: everyone, individuals (with their share), or the payer alone; people can be added here too. */
function SplitBlock({
  doc,
  mode,
  setMode,
  people,
  setPeople,
  split,
  per,
  currency,
  payer,
  set,
}: {
  doc: Y.Doc;
  mode: SplitMode;
  setMode: Dispatch<SetStateAction<SplitMode>>;
  people: string[];
  setPeople: Dispatch<SetStateAction<string[]>>;
  split: string[];
  per: number;
  currency: string;
  payer: string;
  set: (p: Partial<Expense>) => void;
}) {
  return (
    <div className={BOX}>
      <div className="flex items-center justify-between px-4 pt-3">
        <span className="text-[15px] font-bold">Split</span>
        <Menu
          label={mode === "everyone" ? "Everyone" : mode === "none" ? "Don't split" : "Individuals"}
          options={[
            { key: "individuals", label: "Individuals", hint: "Choose who shares it", on: mode === "individuals" },
            { key: "everyone", label: "Everyone", hint: "Split evenly", on: mode === "everyone" },
            { key: "none", label: "Don't split", hint: "The payer covers it", on: mode === "none" },
          ]}
          onPick={(k) => {
            setMode(k as SplitMode);
            set({ splitWith: k === "none" ? [payer] : people });
          }}
        />
      </div>
      <SplitPeople
        doc={doc}
        mode={mode}
        setMode={setMode}
        people={people}
        setPeople={setPeople}
        split={split}
        per={per}
        currency={currency}
        set={set}
      />
      <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-[13px]">
        <span className="font-bold">{per > 0 ? `${formatMoney(per, currency)}/person` : "—"}</span>
        <span className="text-muted">
          {split.length} {split.length === 1 ? "person" : "people"}
        </span>
      </div>
    </div>
  );
}

/** Each person with a tick to share the cost (or the list of sharers), and a box to add someone new. */
function SplitPeople({
  doc,
  mode,
  setMode,
  people,
  setPeople,
  split,
  per,
  currency,
  set,
}: {
  doc: Y.Doc;
  mode: SplitMode;
  setMode: Dispatch<SetStateAction<SplitMode>>;
  people: string[];
  setPeople: Dispatch<SetStateAction<string[]>>;
  split: string[];
  per: number;
  currency: string;
  set: (p: Partial<Expense>) => void;
}) {
  const [newPerson, setNewPerson] = useState("");
  const addPerson = () => {
    const n = newPerson.trim();
    if (!n || people.includes(n)) return setNewPerson("");
    const next = [...people, n];
    setPeople(next);
    updateMeta(doc, { travelers: next });
    set({ splitWith: [...split, n] });
    setNewPerson("");
  };

  return (
    <ul className="space-y-1 px-4 py-2.5">
      {people.map((t) => {
        if (mode !== "individuals" && !split.includes(t)) return null;
        const on = split.includes(t);
        return (
          <li key={t}>
            <label className="flex cursor-pointer items-center gap-3 py-1 text-[15px]">
              {mode === "individuals" && (
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => {
                    const next = on ? split.filter((x) => x !== t) : [...split, t];
                    set({ splitWith: next });
                    if (next.length === people.length) setMode("everyone");
                  }}
                  className="size-[18px] accent-[var(--accent)]"
                />
              )}
              <Avatar name={t} />
              <span className="flex-1">{t}</span>
              {on && per > 0 && <span className="text-[13px] text-muted tabular-nums">{formatMoney(per, currency)}</span>}
            </label>
          </li>
        );
      })}
      <li className="flex items-center gap-2 pt-1">
        <Plus className="size-4 text-muted" />
        <input
          value={newPerson}
          onChange={(ev) => setNewPerson(ev.target.value)}
          onKeyDown={(ev) => ev.key === "Enter" && (ev.preventDefault(), addPerson())}
          onBlur={addPerson}
          placeholder="Add person"
          className="min-w-0 flex-1 bg-transparent py-1 text-[15px] outline-none placeholder:text-muted/60"
        />
      </li>
    </ul>
  );
}

function DateRow({ date, set }: { date?: string; set: (p: Partial<Expense>) => void }) {
  return (
    <div className="flex items-center gap-2 px-1 text-[14px]">
      <span className="font-bold text-muted">Date:</span>
      <DateField value={date} onChange={(v) => set({ date: v })} clearable placeholder="No date" className="rounded-full px-2.5 py-1 font-semibold hover:bg-surface-2" />
    </div>
  );
}

function Avatar({ name }: { name: string }) {
  return <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-[12px] font-bold text-fg">{name.slice(0, 1).toUpperCase()}</span>;
}
