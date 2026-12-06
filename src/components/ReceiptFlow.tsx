import { fmtTime } from "./TimeField";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import { useParams } from "react-router-dom";
import { ArrowLeft, Camera, Check, CalendarPlus, Loader2, MapPin, Plus, Receipt as ReceiptIcon, Trash2, X } from "lucide-react";
import type * as Y from "yjs";
import { saveExpense, walletFor, walletsOf, type Expense, type ExpenseCategory, type Item, type Receipt, type ReceiptItem, type Reservation, type TripState, type Wallet } from "../lib/trips";
import { travelersOf, walletRates } from "../lib/budget";
import { formatMoney, useConverter } from "../lib/fx";
import { WalletChips } from "./PrepaidCards";
import { lineCosts, matchBooking, matchStop, parseReceipt, photoToJpeg, sharesByItem, uploadReceiptPhoto } from "../lib/receipt";
import { CurrencySelect } from "./CurrencySelect";
import { DateField } from "./DatePicker";
import { Menu } from "./Menu";
import { daysBetween, formatShort, todayISO } from "../lib/dates";
import { addPlace, type NewPlace } from "../lib/itemActions";
import { autocomplete, GOOGLE_KEY } from "../lib/google";
import { placeFromSuggestion } from "../lib/gmaps";
import { bestIndex, clockOf, type PlanTimes } from "../lib/receiptStop";
import { dayChips } from "../lib/dayChips";

const CATS: { key: ExpenseCategory; label: string }[] = [
  { key: "food", label: "Food" },
  { key: "groceries", label: "Groceries" },
  { key: "drinks", label: "Drinks" },
  { key: "shopping", label: "Shopping" },
  { key: "activities", label: "Activities" },
  { key: "transit", label: "Transit" },
  { key: "other", label: "Other" },
];

type Step = "reading" | "details" | "paid" | "split" | "items";

type Setter<T> = Dispatch<SetStateAction<T>>;
type SetItem = (k: number, patch: Partial<ReceiptItem>) => void;

interface Props {
  doc: Y.Doc;
  state: TripState;
  /** A new photo to read… */
  file?: File;
  /** …or an existing receipt to edit. */
  expense?: Expense;
  /** Opened from a stop: it's the stop's receipt (no matching needed). */
  stop?: Item;
  onClose: () => void;
}

/** The times the plan shows, by item id (provided by the trip page; empty elsewhere). */
export const PlanTimesContext = createContext<PlanTimes>(new Map());

/** The pill chip for a choice: filled with the accent when on. */
const chip = (on: boolean) => `rounded-full px-3.5 py-2 text-[14px] font-semibold ${on ? "bg-accent text-on-accent" : "bg-surface-2 text-muted hover:text-fg"}`;

/**
 * Scan a receipt into Budget → Receipts: Claude reads the photo, you check it, say who paid and
 * who's charged (just the payer, an even split, or item by item, with tax/tip spread per item).
 */
export function ReceiptFlow({ doc, state, file, expense, stop, onClose }: Props) {
  const people = travelersOf(state);
  const currency0 = state.meta.currency ?? "CAD";
  const [step, setStep] = useState<Step>(file ? "reading" : "details");
  const [err, setErr] = useState<string | null>(null);
  const [r, setR] = useState<Receipt>(expense?.receipt ?? { merchant: "", items: [] });
  const [total, setTotal] = useState<number | undefined>(expense?.amount);
  const [cur, setCur] = useState(expense?.currency ?? currency0);
  const [date, setDate] = useState<string | undefined>(expense?.date ?? stopDate(stop) ?? clampDate(todayISO(), state));
  const [cat, setCat] = useState<ExpenseCategory>(expense?.category ?? "food");
  const [itemId, setItemId] = useState<string | undefined>(expense?.itemId ?? stop?.id);
  // The booking it is for (instead of a stop)
  const [resId, setResId] = useState<string | undefined>(expense?.resId);
  const [paidBy, setPaidBy] = useState(expense?.paidBy ?? people[0]);
  const [split, setSplit] = useState<Receipt["split"]>(expense?.receipt?.split ?? (people.length > 1 ? "even" : "payer"));
  const [evenWith, setEvenWith] = useState<string[]>(expense?.splitWith?.length ? expense.splitWith : people);
  // What the card was really charged, in the card's currency (only used when it differs from the receipt's)
  const [charged, setCharged] = useState<number | undefined>(expense?.charged);
  const cardCur = expense?.chargedCurrency ?? currency0;
  // Paid with a prepaid card (Suica…): the card's owner paid, and its loaded rate gives the trip-currency value
  const wallets = walletsOf(state.meta);
  // Held as a card id (an expense saved before ids names its card: it resolves to the same card)
  const [wallet, setWallet] = useState<string | undefined>(walletFor({ wallets }, expense?.wallet)?.id);
  const card = walletFor({ wallets }, wallet);
  const fx = useConverter(currency0);
  const cardRates = useMemo(() => walletRates(state, fx.convert), [state, fx]);
  const started = useRef(false);
  // The trip this receipt belongs to (its photo is stored under it), and the photo's JPEG until saved
  const { id: tripId } = useParams();
  const photo = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The time printed on the receipt (the photo's time and "now" are fallbacks, see receiptClock)
  const [printedTime, setPrintedTime] = useState<string>();
  const receiptTime = useMemo(() => receiptClock(printedTime, file, date), [printedTime, file, date]);
  // Add a stop for the receipt to the day's plan (on by default), and the place looked up for it
  // null = not touched: follows the default (new receipts, but not konbini-style errands)
  const [planChoice, setPlanChoice] = useState<boolean | null>(null);
  const [found, setFound] = useState<{
    key: string;
    place: NewPlace;
    near?: [number, number];
  } | null>(null);
  const planTimes = useContext(PlanTimesContext);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  // Read the photo
  useEffect(() => {
    if (!file || started.current) return;
    started.current = true;
    (async () => {
      try {
        const img = await photoToJpeg(file);
        photo.current = img;
        const { out, r: parsed, total: parsedTotal } = await readPhoto(img, state, currency0);
        setR(parsed);
        setTotal(parsedTotal);
        if (out.currency) setCur(out.currency.toUpperCase());
        if (out.date) setDate(out.date);
        setPrintedTime(clockOf(out.time));
        if (out.category) setCat(out.category);
        // A transit IC card (Suica…) paid it: when the trip has just the one card, that's the one
        if (out.payment === "ic" && !expense && wallets.length === 1) {
          const w = wallets[0];
          setWallet(w.id);
          setCur(w.currency);
          setPaidBy(w.owner);
        }
        // From Budget: find the stop it belongs to, else the booking it's for (by title, on the receipt's day)
        if (!stop) {
          const day = out.date ?? date;
          const hit = matchStop(out.merchant, day, state.items);
          setItemId(hit?.id);
          setResId(hit || !day ? undefined : matchBooking(out.merchant, dayBookings(state.reservations, day))?.id);
        }
        setStep("details");
      } catch (e) {
        setErr((e as Error).message || "Couldn't read the receipt");
        setStep("details");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  // The stop a receipt adds: only when it isn't linked to one and has a merchant and a date in the trip
  const merchant = r.merchant.trim();
  const inTrip = !!date && date >= state.meta.startDate && date <= state.meta.endDate;
  const canAdd = !itemId && !resId && !!merchant && inTrip;
  // Still around the place: the receipt is from today, within 3 h of now (so the phone is a good "near")
  const nearNow = !!receiptTime && date === todayISO() && withinHours(receiptTime, 3);
  const centre = useMemo(() => dayCentre(state, date), [state, date]);
  const centreRef = useRef(centre);
  centreRef.current = centre;
  useEffect(() => {
    if (!canAdd) return;
    const ctrl = new AbortController();
    const key = `${merchant}|${date}`;
    const timer = setTimeout(async () => {
      const phone = nearNow ? await phoneSpot() : undefined;
      const near = phone ?? centreRef.current;
      let place: NewPlace | undefined;
      if (GOOGLE_KEY) {
        const [sug] = await autocomplete(merchant, near, ctrl.signal, phone ? 3000 : 15000).catch(() => []);
        if (sug && !ctrl.signal.aborted) place = await placeFromSuggestion(sug).catch(() => undefined);
      }
      if (ctrl.signal.aborted) return;
      // No match: the merchant's name, pinned at the phone when it's known
      setFound({
        key,
        near,
        place: place ?? { name: merchant, lat: phone?.[1], lng: phone?.[0] },
      });
    }, 600);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [canAdd, merchant, date, nearNow]);
  const current = found?.key === `${merchant}|${date}` ? found : undefined;
  const placeNow: NewPlace = current?.place ?? { name: merchant };
  // Quick buys (konbini, drugstores, groceries, transit) aren't worth a stop; restaurants and sights are
  const errand = isErrand(merchant, cat, current?.place && "category" in current.place ? (current.place as { category?: string }).category : undefined);
  const addToPlan = planChoice ?? (!expense && !errand);
  const dayItems = state.items.filter((i) => !!date && i.section === `day:${date}`);
  // Each stop's time as the plan shows it; stops the plan doesn't time keep their own
  const dayTimes: PlanTimes = new Map(dayItems.map((it) => [it.id, planTimes.get(it.id) ?? { start: it.startTime, end: it.endTime }]));
  const spotIndex = canAdd
    ? bestIndex(dayItems, dayTimes, {
        time: receiptTime,
        lat: placeNow.lat,
        lng: placeNow.lng,
      })
    : undefined;
  const dayNo = date ? daysBetween(state.meta.startDate, state.meta.endDate).indexOf(date) + 1 : 0;

  const costs = useMemo(() => lineCosts(r, total), [r, total]);
  const itemShares = useMemo(() => sharesByItem(r, total ?? 0), [r, total]);
  const unassigned = r.items.filter((i) => !i.who?.length).length;
  const linked = state.items.find((i) => i.id === itemId);
  const linkedRes = resId ? state.reservations.find((r) => r.id === resId) : undefined;
  const setItem: SetItem = (k, patch) =>
    setR((x) => ({
      ...x,
      items: x.items.map((it, j) => (j === k ? { ...it, ...patch } : it)),
    }));
  // The card amount only counts when the receipt is in another currency than the card's
  const cardRate = card && cur === card.currency ? cardRates.get(card.id) : undefined;
  const cardCharge = cardRate == null && cur !== cardCur && charged != null && Number.isFinite(charged) && charged > 0 ? charged : undefined;
  const rate = useMemo(() => (cardCharge != null && total ? cardCharge / total : undefined), [cardCharge, total]);
  // What the amounts show after them: the trip's value at the card's rate, else the typed card amount
  const shown = cardRate != null ? { rate: cardRate, cur: currency0 } : rate != null ? { rate, cur: cardCur } : undefined;
  const pickCard = (w?: Wallet) => {
    setWallet(w?.id);
    if (w) {
      setPaidBy(w.owner);
      setCur(w.currency);
    }
  };

  const save = async () => {
    if (total == null || !Number.isFinite(total) || saving) return;
    setSaving(true);
    // Keep the photo with the receipt when it can be stored; offline or on failure it saves without one
    const photoId = photo.current && tripId ? await uploadReceiptPhoto(tripId, photo.current).then((x) => x.id, () => undefined) : undefined;
    // The stop for the receipt goes into the day's plan, and the receipt is linked to it
    const newId = addToPlan && canAdd && spotIndex != null && date ? addPlace(doc, `day:${date}`, placeNow, spotIndex, { destination: state.meta.destination, near: current?.near ?? state.meta.center }) : undefined;
    saveReceipt(doc, { expense, people, r: photoId ? { ...r, photoId } : r, total, cur, cat, date, paidBy, itemId: newId ?? itemId, resId, split, evenWith, itemShares, charged: cardCharge, cardCur, wallet: card?.id });
    onClose();
  };

  const stops = state.items.filter((i) => i.kind === "place" && !i.section.startsWith("draft:"));
  const sameDay = stops.filter((i) => date && i.section === `day:${date}`);
  // Receipt amounts, with the card's real amount after them once the card total is known
  const money = (n: number) => formatMoney(n, cur) + (shown ? ` · ${formatMoney(n * shown.rate, shown.cur)}` : "");
  // The Save button shows the card's amount when there is one
  const saveMoney = (n: number) => (shown ? formatMoney(n * shown.rate, shown.cur) : formatMoney(n, cur));
  const paidStep = people.length > 1 && !card;

  return createPortal(
    <div className="fixed inset-0 z-[100] grid grid-cols-[minmax(0,1fr)] place-items-center bg-black/60 backdrop-blur-sm sm:p-4" onClick={onClose}>
      <div role="dialog" aria-label="Receipt" onClick={(e) => e.stopPropagation()} className="flex max-h-[100dvh] w-full max-w-md flex-col border border-line bg-surface shadow-2xl max-sm:h-[100dvh] sm:max-h-[92vh] sm:rounded-3xl">
        <FlowHeader step={step} backTo={step === "split" && card ? "details" : BACK[step]} onBack={setStep} onClose={onClose} />

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {step === "reading" && <ReadingStep />}
          {step === "details" && (
            <DetailsStep
              r={r} setR={setR} setItem={setItem} total={total} setTotal={setTotal} cur={cur} setCur={setCur} date={date} setDate={setDate}
              cat={cat} setCat={setCat} itemId={itemId} setItemId={setItemId} linked={linked} resId={resId} setResId={setResId} linkedRes={linkedRes} reservations={state.reservations} stop={stop} expense={expense} stops={stops} sameDay={sameDay} err={err}
              cardCur={cardCur} charged={charged} setCharged={setCharged} rate={shown?.rate} rateCur={shown?.cur} cardRate={cardRate}
              wallets={wallets} wallet={wallet} pickCard={pickCard}
              planRow={canAdd && step === "details" ? ( <PlanRow on={addToPlan} onToggle={() => setPlanChoice(!addToPlan)} line={addToPlan ? (!current ? `Finding ${merchant}…` : `Day ${dayNo} · ${spotLabel(dayItems, spotIndex ?? dayItems.length)}${placeNow.lat == null ? " · no map pin" : ""}`) : "Not added to the plan"} /> ) : null}
            />
          )}

          {step === "paid" && <PaidStep people={people} paidBy={paidBy} setPaidBy={setPaidBy} setStep={setStep} />}

          {step === "split" && <SplitStep people={people} paidBy={paidBy} split={split} setSplit={setSplit} evenWith={evenWith} setEvenWith={setEvenWith} total={total} money={money} />}

          {step === "items" && <ItemsStep r={r} people={people} costs={costs} itemShares={itemShares} unassigned={unassigned} money={money} setItem={setItem} />}
        </div>

        {step !== "reading" && (
          <StepFooter step={step} setStep={setStep} save={save} busy={saving} paidStep={paidStep} total={total} split={split} evenWith={evenWith} lineCount={r.items.length} unassigned={unassigned} saveMoney={saveMoney} />
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Reads a receipt photo (base64 JPEG) with Claude. Returns the raw read, the parsed receipt and
 * its total (worked out from the lines when the receipt doesn't print one).
 */
async function readPhoto(img: string, state: TripState, currency0: string) {
  const out = await parseReceipt(img, {
    destination: state.meta.destination,
    currency: currency0,
  });
  const items = (out.items ?? []).filter((i) => i && typeof i.price === "number");
  const r: Receipt = {
    merchant: out.merchant ?? "",
    items,
    subtotal: out.subtotal,
    tax: out.tax_included ? undefined : out.tax,
    tip: out.tip,
    taxIncluded: !!out.tax_included,
  };
  const sum = items.reduce((a, b) => a + b.price, 0) + (out.tax_included ? 0 : (out.tax ?? 0)) + (out.tip ?? 0);
  return { out, r, total: out.total ?? Math.round(sum * 100) / 100 };
}

/** Writes the receipt as an expense: charged to the payer, split evenly, or split by item. */
function saveReceipt(
  doc: Y.Doc,
  { expense, people, r, total, cur, cat, date, paidBy, itemId, resId, split, evenWith, itemShares, charged, cardCur, wallet }: { expense?: Expense; people: string[]; r: Receipt; total: number; cur: string; cat: ExpenseCategory; date?: string; paidBy: string; itemId?: string; resId?: string; split: Receipt["split"]; evenWith: string[]; itemShares: Record<string, number>; charged?: number; cardCur: string; wallet?: string },
) {
  const base = {
    id: expense?.id,
    createdAt: expense?.createdAt,
    kind: "receipt" as const,
    title: r.merchant.trim() || "Receipt",
    amount: total,
    currency: cur,
    category: cat,
    date,
    paidBy,
    itemId,
    // Only a booking or a stop, never both (undefined removes the stored field)
    resId: itemId ? undefined : resId,
    receipt: { ...r, split },
    // Only when the card was charged in another currency; undefined removes the stored fields
    charged,
    chargedCurrency: charged != null ? cardCur : undefined,
    // The prepaid card it was paid with (undefined = card or cash)
    wallet,
  };
  if (split === "payer") saveExpense(doc, { ...base, splitWith: [paidBy], shares: undefined });
  else if (split === "even")
    saveExpense(doc, {
      ...base,
      splitWith: evenWith.length && evenWith.length < people.length ? evenWith : undefined,
      shares: undefined,
    });
  else
    saveExpense(doc, {
      ...base,
      splitWith: Object.keys(itemShares),
      shares: itemShares,
    });
}

/** The step before each step, for the back arrow. */
const BACK: Partial<Record<Step, Step>> = {
  paid: "details",
  split: "paid",
  items: "split",
};

/** The "reading the photo" spinner, while Claude reads the receipt. */
function ReadingStep() {
  return (
    <div className="grid place-items-center gap-3 py-16 text-center text-muted">
      <Loader2 className="size-8 animate-spin text-accent" />
      <p>Reading every line, the tax and the total…</p>
    </div>
  );
}

/** The top bar: back arrow (when there is a step before this one), the title, and close. */
function FlowHeader({ step, backTo, onBack, onClose }: { step: Step; backTo?: Step; onBack: (s: Step) => void; onClose: () => void }) {
  return (
    <div className="flex items-center gap-2 border-b border-line px-4 py-3">
      {backTo ? (
        <button onClick={() => onBack(backTo)} className="grid size-9 place-items-center rounded-full text-muted hover:text-fg" aria-label="Back">
          <ArrowLeft className="size-5" />
        </button>
      ) : (
        <span className="grid size-9 place-items-center text-accent">
          <ReceiptIcon className="size-5" />
        </span>
      )}
      <h2 className="min-w-0 flex-1 truncate font-display text-[20px]">
        {step === "reading" ? "Reading receipt…" : step === "details" ? "Check the receipt" : step === "paid" ? "Who paid?" : step === "split" ? "Who's it for?" : "Who had what?"}
      </h2>
      <button onClick={onClose} className="grid size-9 place-items-center rounded-full border border-line text-muted hover:text-fg" aria-label="Close">
        <X className="size-4" />
      </button>
    </div>
  );
}

interface DetailsProps {
  wallets: Wallet[];
  wallet: string | undefined;
  pickCard: (w?: Wallet) => void;
  /** The trip's value per unit of the card currency, when the card has a rate (then the card amount isn't asked for). */
  cardRate: number | undefined;
  rateCur: string | undefined;
  r: Receipt;
  setR: Setter<Receipt>;
  setItem: SetItem;
  total: number | undefined;
  setTotal: Setter<number | undefined>;
  cur: string;
  setCur: Setter<string>;
  date: string | undefined;
  setDate: Setter<string | undefined>;
  cat: ExpenseCategory;
  setCat: Setter<ExpenseCategory>;
  itemId: string | undefined;
  setItemId: Setter<string | undefined>;
  linked: Item | undefined;
  resId: string | undefined;
  setResId: Setter<string | undefined>;
  linkedRes: Reservation | undefined;
  reservations: Reservation[];
  stop?: Item;
  expense?: Expense;
  stops: Item[];
  sameDay: Item[];
  err: string | null;
  cardCur: string;
  charged: number | undefined;
  setCharged: Setter<number | undefined>;
  rate: number | undefined;
  planRow: ReactNode;
}

/** Step 1: the merchant, date, currency, stop, category, line items and totals, as read or typed in. */
function DetailsStep({ wallets, wallet, pickCard, cardRate, rateCur, r, setR, setItem, total, setTotal, cur, setCur, date, setDate, cat, setCat, itemId, setItemId, linked, resId, setResId, linkedRes, reservations, stop, expense, stops, sameDay, err, cardCur, charged, setCharged, rate, planRow }: DetailsProps) {
  const bookings = useMemo(() => bookingChoices(reservations, date), [reservations, date]);
  return (
    <div className="space-y-4">
      {err && <p className="rounded-xl bg-danger/10 px-3 py-2 text-[13px] text-danger">{err}. Fill it in by hand, or try a clearer photo.</p>}
      <input value={r.merchant} onChange={(e) => setR({ ...r, merchant: e.target.value })} placeholder="Where (shop or restaurant)" className="w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-[16px] font-semibold outline-none focus:border-accent" />
      <div className="flex gap-2">
        <DateField value={date} onChange={setDate} placeholder="Date" className="min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 py-2.5 text-[15px]" />
        <CurrencySelect value={cur} onChange={setCur} className="rounded-xl border border-line bg-bg px-3 text-[15px]" />
      </div>
      {wallets.length > 0 && (
        <div>
          <p className="mb-1.5 text-[12px] font-semibold text-muted">Paid with</p>
          <WalletChips wallets={wallets} value={wallet} onPick={pickCard} />
        </div>
      )}

      {/* The stop it was spent at */}
      <StopRow itemId={itemId} setItemId={setItemId} linked={linked} resId={resId} setResId={setResId} linkedRes={linkedRes} bookings={bookings} stop={stop} expense={expense} stops={stops} sameDay={sameDay} date={date} />
      {planRow}

      <CategoryChips cat={cat} setCat={setCat} />

      <LineItems r={r} setR={setR} setItem={setItem} rate={rate} cardCur={cardCur} rateCur={rateCur} />

      <TotalsBlock r={r} setR={setR} total={total} setTotal={setTotal} cur={cur} cardCur={cardCur} charged={charged} setCharged={setCharged} hideCard={cardRate != null} />
    </div>
  );
}

/** A booking a receipt can be for: the day it's listed under, and the verb and clock its plan chip shows. */
interface BookingChoice {
  r: Reservation;
  day: string;
  verb: string;
  clock?: string;
}

/**
 * The bookings a receipt can be for, the receipt's day first (in the plan's order), then the other
 * days' by date. A booking is listed once, under its first day; a night's stay has no moment, so it's left out.
 */
function bookingChoices(reservations: Reservation[], date: string | undefined): BookingChoice[] {
  const days = [...new Set(reservations.flatMap((r) => [r.startDate, r.endDate]).filter((d): d is string => !!d))].sort();
  const order = date ? [date, ...days.filter((d) => d !== date)] : days;
  const seen = new Set<string>();
  const out: BookingChoice[] = [];
  for (const day of order) {
    for (const c of dayChips(reservations, day)) {
      if (c.verb === "Staying" || seen.has(c.r.id)) continue;
      seen.add(c.r.id);
      out.push({ r: c.r, day, verb: c.verb, clock: c.clock });
    }
  }
  return out;
}

/** The bookings with a moment on a day (matched by title against a receipt's merchant). */
function dayBookings(reservations: Reservation[], day: string): Reservation[] {
  return dayChips(reservations, day)
    .filter((c) => c.verb !== "Staying")
    .map((c) => c.r);
}

/** The stop menu row: which stop or booking this was spent at (today's first), and whether it was matched. */
function StopRow({
  itemId,
  setItemId,
  linked,
  resId,
  setResId,
  linkedRes,
  bookings,
  stop,
  expense,
  stops,
  sameDay,
  date,
}: {
  itemId: string | undefined;
  setItemId: Setter<string | undefined>;
  linked: Item | undefined;
  resId: string | undefined;
  setResId: Setter<string | undefined>;
  linkedRes: Reservation | undefined;
  bookings: BookingChoice[];
  stop?: Item;
  expense?: Expense;
  stops: Item[];
  sameDay: Item[];
  /** The receipt's date (its stops and bookings come first) */
  date?: string;
}) {
  const planTimes = useContext(PlanTimesContext);
  // "3 · FamilyMart" and "Dec 3 · 2:15 PM": the same shop twice in a day reads apart by pin and time
  const nameOf = (s: Item) => {
    const n = planTimes.get(s.id)?.label;
    return n ? `${n} · ${s.name}` : s.name;
  };
  const hintOf = (s: Item) => {
    if (!s.section.startsWith("day:")) return "List";
    const t = planTimes.get(s.id)?.start ?? s.startTime;
    return [formatShort(s.section.slice(4)), t ? fmtTime(t) : ""].filter(Boolean).join(" · ");
  };
  // A booking's pin number (the day's plan numbers it too), and "Dec 2 · 12:00 PM · Reservation"
  const bookingName = (b: BookingChoice) => {
    const n = planTimes.get(`res:${b.r.id}`)?.label;
    return n ? `${n} · ${b.r.title}` : b.r.title;
  };
  const bookingHint = (b: BookingChoice) => [formatShort(b.day), b.clock ? fmtTime(b.clock) : "", b.verb].filter(Boolean).join(" · ");
  const linkedBooking = linkedRes && bookings.find((b) => b.r.id === linkedRes.id);
  const shownLink = linked
    ? `${nameOf(linked)}${linked.section.startsWith("day:") ? ` · ${hintOf(linked)}` : ""}`
    : linkedBooking
      ? `${bookingName(linkedBooking)} · ${bookingHint(linkedBooking)}`
      : linkedRes?.title ?? "Not linked";
  return (
    <div className="flex items-center gap-2 text-[14px]">
      <MapPin className="size-4 shrink-0 text-muted" />
      <Menu
        label={<span className="max-w-[16rem] truncate">{shownLink}</span>}
        options={[
          { key: "", label: "Not linked", on: !itemId && !resId },
          // The receipt's day first, stops and bookings together in pin order; then the other days
          ...[
            ...sameDay.map((s) => ({ key: s.id, label: nameOf(s), hint: hintOf(s), on: s.id === itemId, n: Number(planTimes.get(s.id)?.label) })),
            ...bookings.filter((b) => b.day === date).map((b) => ({ key: `res:${b.r.id}`, label: bookingName(b), hint: bookingHint(b), on: b.r.id === resId, n: Number(planTimes.get(`res:${b.r.id}`)?.label) })),
          ]
            .sort((a, b) => (Number.isFinite(a.n) ? a.n : 999) - (Number.isFinite(b.n) ? b.n : 999))
            .map(({ n: _n, ...o }) => o),
          ...stops
            .filter((s) => !sameDay.includes(s))
            .sort((a, b) => a.section.localeCompare(b.section))
            .map((s) => ({ key: s.id, label: nameOf(s), hint: hintOf(s), on: s.id === itemId })),
          ...bookings.filter((b) => b.day !== date).map((b) => ({ key: `res:${b.r.id}`, label: bookingName(b), hint: bookingHint(b), on: b.r.id === resId })),
        ]}
        onPick={(k) => {
          // A stop and a booking are one link: picking one clears the other
          if (k.startsWith("res:")) {
            setResId(k.slice(4));
            setItemId(undefined);
          } else {
            setItemId(k || undefined);
            setResId(undefined);
          }
        }}
        searchable
        align="left"
      />
      {(linked || linkedRes) && !stop && !expense && <span className="text-[12px] text-accent">matched</span>}
    </div>
  );
}

/** The category chips: one is always selected. */
function CategoryChips({ cat, setCat }: { cat: ExpenseCategory; setCat: Setter<ExpenseCategory> }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {CATS.map((c) => (
        <button key={c.key} onClick={() => setCat(c.key)} className={chip(cat === c.key).replace("py-2", "py-1.5").replace("text-[14px]", "text-[13px]")}>
          {c.label}
        </button>
      ))}
    </div>
  );
}

/** The line-items box: edit a line's name and price, mark it taxable, remove it, or add one. */
function LineItems({ r, setR, setItem, rate, cardCur, rateCur }: { r: Receipt; setR: Setter<Receipt>; setItem: SetItem; rate: number | undefined; cardCur: string; rateCur?: string }) {
  return (
    <div className="rounded-2xl border border-line">
      {r.items.map((it, k) => (
        <div key={k} className="flex items-center gap-2 border-b border-line/70 px-3 py-1.5 last:border-b-0">
          <input value={it.name} onChange={(e) => setItem(k, { name: e.target.value })} className="min-w-0 flex-1 bg-transparent py-1 text-[14px] outline-none" aria-label="Item" />
          {!r.taxIncluded && r.tax ? (
            <button onClick={() => setItem(k, { taxable: it.taxable === false })} title={it.taxable === false ? "No tax on this line" : "Taxed"} className={`rounded px-1.5 text-[11px] font-bold ${it.taxable === false ? "text-muted/50 line-through" : "text-muted"}`}>
              TAX
            </button>
          ) : null}
          <PriceInput value={it.price} onValue={(price) => setItem(k, { price })} />
          {rate != null && Number.isFinite(it.price) && <span className="w-24 shrink-0 text-right text-[12px] tabular-nums text-muted">{formatMoney(it.price * rate, rateCur ?? cardCur)}</span>}
          <button onClick={() => setR({ ...r, items: r.items.filter((_, j) => j !== k) })} className="text-muted hover:text-danger" aria-label="Remove line">
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ))}
      <button onClick={() => setR({ ...r, items: [...r.items, { name: "", price: 0 }] })} className="flex w-full items-center gap-1.5 px-3 py-2 text-[13px] font-semibold text-muted hover:text-fg">
        <Plus className="size-3.5" /> Add line
      </button>
    </div>
  );
}

/** Tax, tip and total, with the switch between tax included in the prices or added on top. */
function TotalsBlock({ r, setR, total, setTotal, cur, cardCur, charged, setCharged, hideCard }: { r: Receipt; setR: Setter<Receipt>; total: number | undefined; setTotal: Setter<number | undefined>; cur: string; cardCur: string; charged: number | undefined; setCharged: Setter<number | undefined>; hideCard: boolean }) {
  return (
    <div className="space-y-1.5 text-[14px]">
      <label className="flex items-center justify-between gap-3">
        <span className="text-muted">{r.taxIncluded ? "Tax (included in prices)" : "Tax added on top"}</span>
        <input
          type="number"
          step="any"
          value={r.tax ?? ""}
          onChange={(e) =>
            setR({
              ...r,
              tax: e.target.value === "" ? undefined : Number(e.target.value),
            })
          }
          disabled={r.taxIncluded}
          className="w-24 rounded-lg bg-bg px-2 py-1 text-right tabular-nums outline-none disabled:opacity-50"
        />
      </label>
      <label className="flex items-center justify-between gap-3">
        <span className="text-muted">Tip</span>
        <input
          type="number"
          step="any"
          value={r.tip ?? ""}
          onChange={(e) =>
            setR({
              ...r,
              tip: e.target.value === "" ? undefined : Number(e.target.value),
            })
          }
          className="w-24 rounded-lg bg-bg px-2 py-1 text-right tabular-nums outline-none"
        />
      </label>
      <label className="flex items-center justify-between gap-3 text-[16px] font-bold">
        <span>Total</span>
        <input type="number" step="any" value={total ?? ""} onChange={(e) => setTotal(e.target.value === "" ? undefined : Number(e.target.value))} className="w-28 rounded-lg bg-bg px-2 py-1 text-right tabular-nums outline-none focus:ring-1 focus:ring-accent" />
      </label>
      {cur !== cardCur && !hideCard && (
        <>
          <label className="flex items-center justify-between gap-3">
            <span className="text-muted">On your card</span>
            <span className="flex items-center gap-1.5">
              <input type="number" step="any" value={charged ?? ""} onChange={(e) => setCharged(e.target.value === "" ? undefined : Number(e.target.value))} className="w-28 rounded-lg bg-bg px-2 py-1 text-right tabular-nums outline-none focus:ring-1 focus:ring-accent" />
              <span className="text-[12px] font-semibold text-muted">{cardCur}</span>
            </span>
          </label>
          {total != null && total > 0 && charged != null && charged > 0 && (
            <p className="text-right text-[12px] text-muted tabular-nums">
              1 {cur} = {(charged / total).toPrecision(4)} {cardCur} · card rate
            </p>
          )}
        </>
      )}
      <button onClick={() => setR({ ...r, taxIncluded: !r.taxIncluded })} className="text-[12px] font-semibold text-muted underline-offset-2 hover:text-fg hover:underline">
        {r.taxIncluded ? "Tax is added on top instead" : "Prices already include tax"}
      </button>
    </div>
  );
}

/** Step 2: who paid. */
function PaidStep({ people, paidBy, setPaidBy, setStep }: { people: string[]; paidBy: string; setPaidBy: Setter<string>; setStep: Setter<Step> }) {
  return (
    <div className="flex flex-wrap gap-2">
      {people.map((t) => (
        <button key={t} onClick={() => (setPaidBy(t), setStep(people.length > 1 ? "split" : "split"))} className={chip(paidBy === t)}>
          {t}
        </button>
      ))}
    </div>
  );
}

/** Step 3: who it's for. The three options, plus who shares it when splitting evenly. */
function SplitStep({ people, paidBy, split, setSplit, evenWith, setEvenWith, total, money }: { people: string[]; paidBy: string; split: Receipt["split"]; setSplit: Setter<Receipt["split"]>; evenWith: string[]; setEvenWith: Setter<string[]>; total: number | undefined; money: (n: number) => string }) {
  return (
    <div className="space-y-3">
      {(
        [
          ["payer", `Just ${paidBy}`, "Nobody owes anything"],
          ["even", "Split evenly", "Pick who shares it"],
          ["items", "By item", "Say who had each line; tax and tip follow the items"],
        ] as const
      ).map(([k, title, hint]) => (
        <button key={k} onClick={() => setSplit(k)} className={`flex w-full items-start gap-3 rounded-2xl border p-3.5 text-left ${split === k ? "border-accent bg-accent/10" : "border-line hover:border-muted/50"}`}>
          <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border ${split === k ? "border-accent bg-accent text-on-accent" : "border-line"}`}>{split === k && <Check className="size-3" />}</span>
          <span>
            <span className="block text-[15px] font-bold">{title}</span>
            <span className="block text-[13px] text-muted">{hint}</span>
          </span>
        </button>
      ))}
      {split === "even" && (
        <div className="flex flex-wrap gap-2 pt-1">
          {people.map((t) => {
            const on = evenWith.includes(t);
            return (
              <button key={t} onClick={() => setEvenWith(on ? evenWith.filter((x) => x !== t) : [...evenWith, t])} className={chip(on)}>
                {t}
              </button>
            );
          })}
          {total != null && evenWith.length > 0 && <p className="w-full text-[13px] text-muted">{money(total / evenWith.length)} each</p>}
        </div>
      )}
    </div>
  );
}

/** Step 3 (by item): who had each line, with running totals per person pinned at the bottom. */
function ItemsStep({ r, people, costs, itemShares, unassigned, money, setItem }: { r: Receipt; people: string[]; costs: number[]; itemShares: Record<string, number>; unassigned: number; money: (n: number) => string; setItem: SetItem }) {
  return (
    <div className="space-y-2">
      {r.items.map((it, k) => (
        <div key={k} className="rounded-2xl border border-line p-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="min-w-0 truncate text-[15px] font-semibold">{it.name || "Item"}</p>
            <p className="shrink-0 text-[14px] tabular-nums">{money(costs[k] ?? it.price)}</p>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {people.map((t) => {
              const on = !!it.who?.includes(t);
              return (
                <button
                  key={t}
                  onClick={() =>
                    setItem(k, {
                      who: on ? (it.who ?? []).filter((x) => x !== t) : [...(it.who ?? []), t],
                    })
                  }
                  className={chip(on).replace("py-2", "py-1.5").replace("text-[14px]", "text-[13px]")}
                >
                  {t}
                </button>
              );
            })}
            <button onClick={() => setItem(k, { who: people })} className="rounded-full px-2.5 py-1.5 text-[12px] font-semibold text-muted hover:text-fg">
              Shared
            </button>
          </div>
        </div>
      ))}
      {/* Running totals per person */}
      <div className="sticky bottom-0 -mx-4 border-t border-line bg-surface px-4 pt-3 pb-1">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[14px]">
          {people.map((t) => (
            <span key={t}>
              <span className="text-muted">{t}</span> <span className="font-semibold tabular-nums">{money(itemShares[t] ?? 0)}</span>
            </span>
          ))}
        </div>
        {unassigned > 0 && <p className="mt-1 text-[12px] text-danger">{unassigned} line{unassigned > 1 ? "s" : ""} not given to anyone yet</p>}
      </div>
    </div>
  );
}

/** The bottom bar: the Next or Save button for the current step. */
function StepFooter({ step, setStep, save, busy, paidStep, total, split, evenWith, lineCount, unassigned, saveMoney }: { step: Step; setStep: Setter<Step>; save: () => void; busy: boolean; paidStep: boolean; total: number | undefined; split: Receipt["split"]; evenWith: string[]; lineCount: number; unassigned: number; saveMoney: (n: number) => string }) {
  return (
    <div className="border-t border-line p-4">
      {step === "details" && (
        <button disabled={total == null} onClick={() => setStep(paidStep ? "paid" : "split")} className="w-full rounded-xl bg-accent py-3 font-bold text-on-accent disabled:opacity-50">
          {paidStep ? "Next: who paid" : "Next"}
        </button>
      )}
      {step === "paid" && (
        <button onClick={() => setStep("split")} className="w-full rounded-xl bg-accent py-3 font-bold text-on-accent">
          Next: who it's for
        </button>
      )}
      {step === "split" && (
        <button
          disabled={busy || (split === "even" && !evenWith.length)}
          onClick={() => (split === "items" ? setStep("items") : save())}
          className="w-full rounded-xl bg-accent py-3 font-bold text-on-accent disabled:opacity-50"
        >
          {split === "items" ? "Next: who had what" : busy ? "Saving…" : `Save ${total != null ? saveMoney(total) : ""}`}
        </button>
      )}
      {step === "items" && (
        <button disabled={busy || unassigned > 0 || !lineCount} onClick={save} className="w-full rounded-xl bg-accent py-3 font-bold text-on-accent disabled:opacity-50">
          {busy ? "Saving…" : `Save ${total != null ? saveMoney(total) : ""}`}
        </button>
      )}
    </div>
  );
}

/** The row that adds the receipt's stop to the plan: a switch, and what it would do. */
function PlanRow({ on, onToggle, line }: { on: boolean; onToggle: () => void; line: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line px-3.5 py-3">
      <CalendarPlus className="size-4 shrink-0 text-muted" />
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold">Add to the plan</p>
        <p className="truncate text-[12.5px] text-muted">{line}</p>
      </div>
      <button role="switch" aria-checked={on} aria-label="Add to the plan" onClick={onToggle} className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-surface-2 ring-1 ring-line"}`}>
        <span className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-bg shadow transition-transform ${on ? "translate-x-5" : ""}`} />
      </button>
    </div>
  );
}

/** Where the stop lands, in words: after the stop before it, first, or at the end. */
function spotLabel(items: Item[], index: number) {
  if (index <= 0 || !items.length) return "first stop";
  if (index >= items.length) return "at the end";
  return `after ${items[index - 1].name}`;
}

const localISO = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hhmmOf = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/**
 * When the receipt was paid: the time printed on it, else the photo's time when it was taken on the
 * receipt's day, else now when the receipt is dated today. Undefined when none of those apply.
 */
function receiptClock(printed: string | undefined, file: File | undefined, date: string | undefined): string | undefined {
  if (printed) return printed;
  if (!date) return undefined;
  if (file) {
    const taken = new Date(file.lastModified);
    if (localISO(taken) === date) return hhmmOf(taken);
  }
  if (date === todayISO()) return hhmmOf(new Date());
  return undefined;
}

/** Whether an "HH:MM" time is within `h` hours of now (same day, local time). */
function withinHours(hhmm: string, h: number) {
  const [hh, mm] = hhmm.split(":").map(Number);
  const now = new Date();
  return Math.abs(hh * 60 + mm - (now.getHours() * 60 + now.getMinutes())) <= h * 60;
}

/** The middle of the day's pinned stops, else the trip's centre. [lng, lat]. */
function dayCentre(state: TripState, date: string | undefined): [number, number] | undefined {
  const pins = state.items.filter((i) => !!date && i.section === `day:${date}` && i.kind === "place" && i.lat != null && i.lng != null);
  if (!pins.length) return state.meta.center;
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return [avg(pins.map((p) => p.lng!)), avg(pins.map((p) => p.lat!))];
}

/** The phone's position as [lng, lat], from a fresh-ish fix (4 s at most); undefined if there isn't one. */
function phoneSpot(): Promise<[number, number] | undefined> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve([pos.coords.longitude, pos.coords.latitude]),
      () => resolve(undefined),
      { timeout: 4000, maximumAge: 10 * 60 * 1000 },
    );
  });
}

const stopDate = (s?: Item) => (s?.section.startsWith("day:") ? s.section.slice(4) : undefined);
const clampDate = (d: string, state: TripState) => (d < state.meta.startDate ? state.meta.startDate : d > state.meta.endDate ? state.meta.endDate : d);

/**
 * The camera button: a label around a hidden file input, so the phone's camera opens straight
 * from the tap (a programmatic click wouldn't count as one on iOS).
 */
export function ReceiptButton({ onFile, className = "", children, title = "Scan a receipt" }: { onFile: (f: File) => void; className?: string; children?: React.ReactNode; title?: string }) {
  return (
    <label className={`cursor-pointer ${className}`} title={title} onClick={(e) => e.stopPropagation()}>
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onFile(f);
        }}
      />
      {children ?? <Camera className="size-3.5" />}
    </label>
  );
}

const ERRAND_SHOPS = /7[\s-]?eleven|seven[\s-]?eleven|セブン|family\s?mart|ファミリーマート|ファミマ|lawson|ローソン|ministop|ミニストップ|daily\s?yamazaki|デイリーヤマザキ|new\s?days|seicomart|セイコーマート|poplar|matsumoto\s?kiyoshi|マツモトキヨシ|welcia|ウエルシア|sundrug|サンドラッグ|tsuruha|ツルハ|cocokara|ココカラ|daikoku|ダイコク|sugi\s?(drug|pharmacy)|スギ薬局|kokumin|コクミン|vending|自動販売機|suica|pasmo|icoca|jr\s?east\s?ticket|starbucks|スターバックス|doutor|ドトール|tully|タリーズ|mcdonald|マクドナルド/i;
const ERRAND_TYPES = /convenience|supermarket|grocery|drug\s?store|pharmacy|vending|gas station|transit|train station|subway/i;

/** Small everyday buys that shouldn't become stops in the plan. */
function isErrand(merchant: string, cat: ExpenseCategory, placeType?: string) {
  return ERRAND_SHOPS.test(merchant) || (!!placeType && ERRAND_TYPES.test(placeType)) || cat === "groceries" || cat === "transit" || cat === "transport" || cat === "gas";
}

/**
 * A line's price. While you type it keeps your text as is, so clearing it leaves it empty (not a
 * stuck "0" that turns "1" into "01"); an empty box counts as 0.
 */
function PriceInput({ value, onValue }: { value: number; onValue: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      step="any"
      inputMode="decimal"
      value={draft ?? (Number.isFinite(value) ? String(value) : "")}
      onFocus={(e) => {
        setDraft(Number.isFinite(value) ? String(value) : "");
        e.currentTarget.select();
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        onValue(e.target.value === "" || !Number.isFinite(n) ? 0 : n);
      }}
      onBlur={() => setDraft(null)}
      className="w-20 bg-transparent py-1 text-right text-[14px] tabular-nums outline-none"
      aria-label="Price"
    />
  );
}
