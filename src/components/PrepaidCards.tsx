import { useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import type * as Y from "yjs";
import { ChevronDown, Pencil, Plus, Trash2, WalletCards } from "lucide-react";
import { useAutoAnimate } from "@formkit/auto-animate/react";
import { addWallet, removeExpense, removeWallet, saveExpense, updateWallet, walletsOf, type Expense, type TripState, type Wallet } from "../lib/trips";
import { travelersOf, walletSummary, type WalletSummary } from "../lib/budget";
import { formatMoney } from "../lib/fx";
import { formatShort, todayISO } from "../lib/dates";
import { askConfirm } from "./ConfirmDialog";
import { CurrencySelect } from "./CurrencySelect";
import { DateField } from "./DatePicker";
import { CountUp, SaveLabel, shake, useSaveState, WhyButton } from "./motion";
import { Chips, PeopleChips, type ChipOption } from "./Pickers";
import { EmptyState } from "./EmptyState";
import { FoldHeading, useFolded } from "./Fold";

const pill = (on: boolean) => `rounded-full px-3 py-1.5 text-[13px] font-semibold ${on ? "bg-accent text-on-accent" : "bg-surface-2 text-muted hover:text-fg"}`;
const FIELD = "min-w-0 rounded-xl border border-line bg-bg px-3 py-2 text-[15px] outline-none focus:border-accent";
const round2 = (n: number) => Math.round(n * 100) / 100;

const JAPAN = /japan|日本|tokyo|kyoto|osaka|hokkaido|okinawa|nagoya|sapporo|fukuoka|hiroshima|yokohama|kobe|kanazawa|hakone|nikko|kamakura/i;
/** A trip in Japan: its country, destination or a stop's address says so (the card then defaults to yen). */
export function looksJapanese(state: TripState) {
  return state.meta.countryCode === "jp" || JAPAN.test(state.meta.destination ?? "") || state.items.some((i) => JAPAN.test(i.address ?? ""));
}

/** The "Paid with" chips: Card / cash, then one per prepaid card on the trip. `value` is a card id. */
export function WalletChips({ wallets, value, onPick }: { wallets: Wallet[]; value?: string; onPick: (w: Wallet | undefined) => void }) {
  // Names needn't be unique, so a repeated one is told apart by its owner
  const label = (w: Wallet) => (wallets.filter((x) => x.name === w.name).length > 1 ? `${w.owner}'s ${w.name}` : w.name);
  const options: ChipOption<string | undefined>[] = [{ key: undefined, label: "Card / cash" }, ...wallets.map((w) => ({ key: w.id, label: label(w) }))];
  return <Chips label="Paid with" options={options} isOn={(k) => (k === undefined ? !value : value === k)} onPick={(k) => onPick(wallets.find((w) => w.id === k))} />;
}

/** A list that slides its items into place when they're added, removed or reordered. Keeps the element and classes it's given. */
function AnimatedList({ className, children, ...rest }: HTMLAttributes<HTMLUListElement> & { children: ReactNode }) {
  const [ref] = useAutoAnimate<HTMLUListElement>();
  return (
    <ul ref={ref} className={className} {...rest}>
      {children}
    </ul>
  );
}

/** Budget → Prepaid cards: each card's balance, its top-ups and spending, and the top-up / set-balance actions. */
export function PrepaidCards({ doc, state, readOnly, convert }: { doc: Y.Doc; state: TripState; readOnly: boolean; convert: (a: number, c: string) => number | null }) {
  const [adding, setAdding] = useState(false);
  const [folded, toggle] = useFolded("prepaid");
  const tripCur = state.meta.currency ?? "CAD";
  const cards = walletSummary(state, convert);
  if (readOnly && cards.length === 0) return null;
  const addButton = (
    <button type="button" onClick={() => setAdding(true)} className="flex items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent">
      <Plus className="size-3.5" /> Add card
    </button>
  );
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        {cards.length > 0 ? (
          <h3>
            <FoldHeading title="Prepaid cards" count={cards.length} folded={folded} onToggle={toggle} />
          </h3>
        ) : (
          <h3 className="flex items-center gap-2 font-display text-lg">
            <WalletCards className="size-4 text-muted" /> Prepaid cards
          </h3>
        )}
        {!readOnly && cards.length > 0 && !folded && !adding && addButton}
      </div>
      {cards.length === 0 && !adding && (
        <div className="rounded-xl border border-dashed border-line p-4">
          <EmptyState compact art="wallet" title="No cards yet">Add a Suica or PASMO to track what's left on it.</EmptyState>
          <div className="flex justify-center">{addButton}</div>
        </div>
      )}
      {adding && !(folded && cards.length > 0) && <AddCardForm doc={doc} state={state} onDone={() => setAdding(false)} />}
      {cards.length > 0 && !folded && (
        <AnimatedList className="space-y-2">
          {cards.map((c) => (
            <li key={c.id}>
              <CardRow doc={doc} state={state} card={c} tripCur={tripCur} readOnly={readOnly} />
            </li>
          ))}
        </AnimatedList>
      )}
    </section>
  );
}

function AddCardForm({ doc, state, onDone }: { doc: Y.Doc; state: TripState; onDone: () => void }) {
  const travelers = travelersOf(state);
  const [name, setName] = useState("");
  const [owner, setOwner] = useState(travelers[0]);
  const [currency, setCurrency] = useState(looksJapanese(state) ? "JPY" : (state.meta.currency ?? "CAD"));
  const [err, setErr] = useState("");
  const saver = useSaveState();
  const nameRef = useRef<HTMLInputElement>(null);
  // Why Save is off (the button says it)
  const why = !name.trim() ? "Give the card a name" : false;

  const save = () => {
    if (!name.trim()) return setErr("Name the card");
    if (walletsOf(state.meta).some((x) => x.name === name.trim() && x.owner === owner)) return setErr(`${owner} already has a card called ${name.trim()} on this trip`);
    void saver.run(() => addWallet(doc, { name, owner, currency }), onDone);
  };

  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="mb-3 space-y-3 rounded-2xl border border-line bg-surface p-4">
      <input ref={nameRef} value={name} onChange={(e) => (setName(e.target.value), setErr(""))} placeholder="e.g. Suica" aria-label="Card name" className={`${FIELD} w-full`} />
      <div>
        <p className="mb-1.5 text-xs text-muted">Whose card</p>
        <PeopleChips people={travelers} isOn={(t) => t === owner} onPick={(t) => t && setOwner(t)} />
      </div>
      <div className="flex items-center justify-between gap-3 text-[14px]">
        <span className="text-muted">Holds</span>
        <CurrencySelect value={currency} onChange={setCurrency} className="bg-surface-2 text-[14px]" />
      </div>
      {err && <p className="text-[13px] text-danger">{err}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm text-muted hover:text-fg">
          Cancel
        </button>
        <WhyButton
          type="submit"
          reason={why}
          disabled={saver.state !== "idle"}
          onPointerDown={() => {
            if (why) shake(nameRef.current);
          }}
          className="shrink-0 whitespace-nowrap rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent aria-disabled:opacity-40 disabled:opacity-60"
        >
          <SaveLabel state={saver.state}>Add card</SaveLabel>
        </WhyButton>
      </div>
    </form>
  );
}

function CardRow({ doc, state, card, tripCur, readOnly }: { doc: Y.Doc; state: TripState; card: WalletSummary; tripCur: string; readOnly: boolean }) {
  const [mode, setMode] = useState<null | "topup" | "balance">(null);
  const [history, setHistory] = useState(false);
  const [editing, setEditing] = useState(false);
  const cur = card.currency;
  const used = card.topups.length + card.spends.length;
  const rows = [...card.topups, ...card.spends].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.createdAt - a.createdAt);
  const stats = [
    `Loaded ${formatMoney(card.loaded, cur)}${card.loadedCost != null ? ` (${formatMoney(card.loadedCost, tripCur)})` : ""}`,
    `spent ${formatMoney(card.spent, cur)}`,
    card.rate != null && `1 ${cur} = ${Number(card.rate.toPrecision(4))} ${tripCur}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const toggle = (m: "topup" | "balance") => setMode(mode === m ? null : m);

  return (
    <div data-spot className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-semibold">
          {card.name} <span className="font-normal text-muted">· {card.owner}'s</span>
        </p>
        {!readOnly && (
          <button type="button" onClick={() => setEditing(!editing)} aria-expanded={editing} aria-label={`Edit ${card.name}`} className={`grid size-7 shrink-0 place-items-center rounded-md ${editing ? "bg-surface-2 text-fg" : "text-muted hover:text-fg"}`}>
            <Pencil className="size-3.5" />
          </button>
        )}
      </div>
      {editing && <EditCardForm doc={doc} state={state} card={card} onDone={() => setEditing(false)} />}
      <p className="font-display text-3xl tabular-nums">
        <CountUp value={card.balance} format={(x) => formatMoney(x, cur)} />
      </p>
      <p className="mt-1 text-xs text-muted tabular-nums">{stats}</p>

      {!readOnly && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => toggle("topup")} aria-expanded={mode === "topup"} className={pill(mode === "topup")}>
            Top up
          </button>
          <button type="button" onClick={() => toggle("balance")} aria-expanded={mode === "balance"} className={pill(mode === "balance")}>
            Set balance
          </button>
        </div>
      )}
      {mode === "topup" && <TopUpForm doc={doc} state={state} card={card} tripCur={tripCur} onDone={() => setMode(null)} />}
      {mode === "balance" && <BalanceForm doc={doc} card={card} onDone={() => setMode(null)} />}

      {used > 0 && (
        <button type="button" onClick={() => setHistory(!history)} aria-expanded={history} className="mt-3 flex w-full items-center gap-1 text-xs font-semibold text-muted hover:text-fg">
          <ChevronDown className={`size-3.5 transition-transform ${history ? "rotate-180" : ""}`} />
          {history ? "Hide" : "Show"} top-ups and spending ({used})
        </button>
      )}
      {history && (
        <AnimatedList className="mt-2 divide-y divide-line rounded-xl border border-line">
          {rows.map((e) => (
            <CardRecord key={e.id} e={e} cur={cur} readOnly={readOnly} doc={doc} />
          ))}
        </AnimatedList>
      )}
      {!readOnly && used === 0 && (
        <button
          type="button"
          onClick={async () => (await askConfirm({ title: `Remove ${card.name}?`, body: "It leaves the trip's cards." })) && removeWallet(doc, card.id)}
          className="mt-3 text-xs font-semibold text-muted hover:text-danger"
        >
          Remove card
        </button>
      )}
    </div>
  );
}

/** Inline edit of a card: its name, whose it is, and the currency it holds. */
function EditCardForm({ doc, state, card, onDone }: { doc: Y.Doc; state: TripState; card: WalletSummary; onDone: () => void }) {
  const travelers = travelersOf(state);
  const [name, setName] = useState(card.name);
  const [owner, setOwner] = useState(card.owner);
  const [currency, setCurrency] = useState(card.currency);
  const [err, setErr] = useState("");
  const used = card.topups.length + card.spends.length;
  const saver = useSaveState();
  const nameRef = useRef<HTMLInputElement>(null);
  // Why Save is off (the button says it)
  const why = !name.trim() ? "Give the card a name" : false;

  const save = () => {
    if (!name.trim()) return setErr("Name the card");
    if (name.trim() === card.name && owner === card.owner && currency === card.currency) return onDone();
    if (walletsOf(state.meta).some((x) => x.id !== card.id && x.name === name.trim() && x.owner === owner)) return setErr(`${owner} already has a card called ${name.trim()} on this trip`);
    void saver.run(() => updateWallet(doc, card.id, { name, owner, currency }), onDone);
  };

  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="mt-3 space-y-3 rounded-xl bg-surface-2 p-3">
      <p className="text-xs font-semibold text-muted">Edit card</p>
      <input ref={nameRef} value={name} onChange={(e) => (setName(e.target.value), setErr(""))} placeholder="e.g. Suica" aria-label="Card name" className={`${FIELD} w-full`} />
      <div>
        <p className="mb-1.5 text-xs text-muted">Whose card</p>
        <PeopleChips people={travelers} isOn={(t) => t === owner} onPick={(t) => t && setOwner(t)} />
      </div>
      <div className="flex items-center justify-between gap-3 text-[14px]">
        <span className="text-muted">Holds</span>
        <CurrencySelect value={currency} onChange={(c) => (setCurrency(c), setErr(""))} className="bg-surface text-[14px]" />
      </div>
      {used > 0 && currency !== card.currency && <p className="text-[13px] text-muted">Top-ups and spending in {card.currency} stop counting on this card.</p>}
      {err && <p className="text-[13px] text-danger">{err}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm text-muted hover:text-fg">
          Cancel
        </button>
        <WhyButton
          type="submit"
          reason={why}
          disabled={saver.state !== "idle"}
          onPointerDown={() => {
            if (why) shake(nameRef.current);
          }}
          className="shrink-0 whitespace-nowrap rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent aria-disabled:opacity-40 disabled:opacity-60"
        >
          <SaveLabel state={saver.state}>Save</SaveLabel>
        </WhyButton>
      </div>
    </form>
  );
}

function CardRecord({ e, cur, readOnly, doc }: { e: Expense; cur: string; readOnly: boolean; doc: Y.Doc }) {
  const topup = e.walletKind === "topup";
  const note = topup ? "top-up" : e.walletKind === "adjust" ? "balance correction" : "";
  return (
    <li className="group flex items-center gap-3 px-3 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <p className="truncate">{e.title}</p>
        <p className="text-xs text-muted">{[e.date && formatShort(e.date), note].filter(Boolean).join(" · ")}</p>
      </div>
      <span className={`whitespace-nowrap tabular-nums ${topup ? "text-accent" : ""}`}>
        {topup ? "+" : "−"}
        {formatMoney(e.amount, cur)}
      </span>
      {!readOnly && (
        <button
          type="button"
          aria-label={`Delete ${e.title}`}
          onClick={async () => (await askConfirm({ title: `Delete ${e.title}?`, body: topup ? "The card's balance goes down by this top-up." : "It leaves the budget." })) && removeExpense(doc, e.id)}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:text-danger"
        >
          <Trash2 className="size-3.5" />
        </button>
      )}
    </li>
  );
}

/** Money loaded onto the card: in the card's currency, with what it cost on the trip's card when known. */
function TopUpForm({ doc, state, card, tripCur, onDone }: { doc: Y.Doc; state: TripState; card: WalletSummary; tripCur: string; onDone: () => void }) {
  const cur = card.currency;
  const today = todayISO();
  const [amount, setAmount] = useState<number>();
  const [charged, setCharged] = useState<number>();
  const [date, setDate] = useState<string | undefined>(today >= state.meta.startDate && today <= state.meta.endDate ? today : state.meta.startDate);
  const saver = useSaveState();
  const amountRef = useRef<HTMLInputElement>(null);
  const ok = amount != null && Number.isFinite(amount) && amount > 0;
  const rate = ok && amount && charged != null && charged > 0 && cur !== tripCur ? charged / amount : undefined;
  // Why Top up is off (the button says it)
  const why = ok ? false : "Enter how much was loaded";

  const save = () => {
    if (amount == null || !ok) return;
    void saver.run(
      () =>
        saveExpense(doc, {
          walletKind: "topup",
          wallet: card.id,
          title: `${card.name} top-up`,
          amount,
          currency: cur,
          ...(rate != null ? { charged, chargedCurrency: tripCur } : {}),
          category: "transit",
          paidBy: card.owner,
          splitWith: [card.owner],
          date,
        }),
      onDone,
    );
  };

  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="mt-3 space-y-3 rounded-xl bg-surface-2 p-3">
      <p className="text-xs font-semibold text-muted">Top up</p>
      <div className="flex items-center gap-2">
        <input
          ref={amountRef}
          type="number"
          inputMode="decimal"
          step="any"
          min="0"
          autoFocus
          value={amount ?? ""}
          onChange={(e) => setAmount(e.target.value === "" ? undefined : Number(e.target.value))}
          placeholder="Amount"
          aria-label={`Amount loaded, in ${cur}`}
          className={`${FIELD} flex-1 text-right tabular-nums`}
        />
        <span className="w-10 text-[13px] font-semibold text-muted">{cur}</span>
      </div>
      {cur !== tripCur && (
        <div className="flex items-center gap-2">
          <input
            type="number"
            inputMode="decimal"
            step="any"
            min="0"
            value={charged ?? ""}
            onChange={(e) => setCharged(e.target.value === "" ? undefined : Number(e.target.value))}
            placeholder="On your card"
            aria-label={`On your card, in ${tripCur}`}
            className={`${FIELD} flex-1 text-right tabular-nums`}
          />
          <span className="w-10 text-[13px] font-semibold text-muted">{tripCur}</span>
        </div>
      )}
      {rate != null && <p className="text-right text-[12px] text-muted tabular-nums">1 {cur} = {Number(rate.toPrecision(4))} {tripCur} · card rate</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DateField value={date} onChange={setDate} placeholder="No date" clearable className="rounded-full px-2.5 py-1 text-[14px] font-semibold hover:bg-surface" />
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={onDone} className="shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm text-muted hover:text-fg">
            Cancel
          </button>
          <WhyButton
            type="submit"
            reason={why}
            disabled={saver.state !== "idle"}
            onPointerDown={() => {
              if (why) shake(amountRef.current);
            }}
            className="shrink-0 whitespace-nowrap rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent aria-disabled:opacity-50 disabled:opacity-60"
          >
            <SaveLabel state={saver.state}>Top up</SaveLabel>
          </WhyButton>
        </div>
      </div>
    </form>
  );
}

/** Reconciles the app's balance with the card: the gap becomes an untracked-taps line (spending), or flags a missing top-up. */
function BalanceForm({ doc, card, onDone }: { doc: Y.Doc; card: WalletSummary; onDone: () => void }) {
  const cur = card.currency;
  const [now, setNow] = useState<number>();
  const saver = useSaveState();
  const nowRef = useRef<HTMLInputElement>(null);
  const valid = now != null && Number.isFinite(now);
  // Positive: the card has less than the app says (taps that weren't logged)
  const gap = valid ? round2(card.balance - now) : undefined;
  const add = gap != null && gap > 0.005;
  // Why Add difference is off (the button says it)
  const why = add ? false : !valid ? "Enter what the card says" : gap! < -0.005 ? "Add the missing top-up first" : "Already matches the top-ups";

  const save = () => {
    if (!add || gap == null) return;
    void saver.run(
      () =>
        saveExpense(doc, {
          walletKind: "adjust",
          wallet: card.id,
          title: `${card.name} · untracked taps`,
          amount: gap,
          currency: cur,
          category: "transit",
          paidBy: card.owner,
          splitWith: [card.owner],
          date: todayISO(),
        }),
      onDone,
    );
  };

  const hint =
    gap == null
      ? ""
      : gap < -0.005
        ? "The card has more than the top-ups add up to, so a top-up is probably missing. Add that first."
        : gap <= 0.005
          ? "Matches the top-ups, nothing to add."
          : `Adds ${formatMoney(gap, cur)} of untracked taps as spending.`;

  return (
    <form onSubmit={(e) => (e.preventDefault(), save())} className="mt-3 space-y-3 rounded-xl bg-surface-2 p-3">
      <p className="text-xs font-semibold text-muted">What does the card say now?</p>
      <div className="flex items-center gap-2">
        <input
          ref={nowRef}
          type="number"
          inputMode="decimal"
          step="any"
          min="0"
          autoFocus
          value={now ?? ""}
          onChange={(e) => setNow(e.target.value === "" ? undefined : Number(e.target.value))}
          placeholder={card.balance.toFixed(0)}
          aria-label={`Balance on the card, in ${cur}`}
          className={`${FIELD} flex-1 text-right tabular-nums`}
        />
        <span className="w-10 text-[13px] font-semibold text-muted">{cur}</span>
      </div>
      {hint && <p className="text-[13px] text-muted">{hint}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm text-muted hover:text-fg">
          Cancel
        </button>
        <WhyButton
          type="submit"
          reason={why}
          disabled={saver.state !== "idle"}
          onPointerDown={() => {
            if (why && !valid) shake(nowRef.current);
          }}
          className="shrink-0 whitespace-nowrap rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent aria-disabled:opacity-50 disabled:opacity-60"
        >
          <SaveLabel state={saver.state}>Add difference</SaveLabel>
        </WhyButton>
      </div>
    </form>
  );
}
