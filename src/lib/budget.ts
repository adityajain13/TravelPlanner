import type { CostSplit, Expense, ExpenseCategory, Item, Reservation, ReservationType, TripState } from "./trips";
import { lineCosts } from "./receipt";

export const CATEGORIES: ExpenseCategory[] = ["flights", "lodging", "car", "transit", "food", "drinks", "sightseeing", "activities", "shopping", "gas", "groceries", "other"];

export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  flights: "Flights",
  lodging: "Lodging",
  car: "Car rental",
  transit: "Transit",
  transport: "Transit",
  food: "Food",
  drinks: "Drinks",
  sightseeing: "Sightseeing",
  activities: "Activities",
  shopping: "Shopping",
  gas: "Gas",
  groceries: "Groceries",
  other: "Other",
};

export const normCategory = (c?: ExpenseCategory): ExpenseCategory => (c === "transport" ? "transit" : c && c in CATEGORY_LABEL ? c : "other");

const RES_CATEGORY: Record<ReservationType, ExpenseCategory> = {
  flight: "flights",
  lodging: "lodging",
  car: "car",
  train: "transit",
  restaurant: "food",
  other: "other",
};

export interface Line {
  id: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  currency: string;
  converted: number | null; // in trip currency
  date?: string;
  paidBy: string;
  splitWith: string[];
  /** Uneven split (receipts by item): each person's part in `currency`. */
  shares?: Record<string, number>;
  fromReservation?: Reservation;
  fromItem?: boolean;
  item?: Item;
  expense?: Expense;
}

const people = (c: CostSplit, travelers: string[]) => {
  const split = c.costSplit?.filter((t) => travelers.includes(t));
  return { paidBy: c.costPaidBy && travelers.includes(c.costPaidBy) ? c.costPaidBy : travelers[0], splitWith: split?.length ? split : travelers };
};

/** Expenses plus reservation costs, normalised into one list in the trip currency. */
export function budgetLines(state: TripState, convert: (a: number, c: string) => number | null): Line[] {
  const travelers = travelersOf(state);
  const tripCurrency = state.meta.currency ?? "CAD";
  const cards = new Map((state.meta.wallets ?? []).map((w) => [w.name, w]));
  const rates = walletRates(state, convert);
  // Top-ups are transfers onto a card, not spending: they're left out (and so stay out of settle-up)
  const lines: Line[] = state.expenses
    .filter((e) => e.walletKind !== "topup")
    .map((e) => {
      // A card only pays for what it can pay in its own currency; anything else is an ordinary expense
      const card = e.wallet && e.currency === cards.get(e.wallet)?.currency ? cards.get(e.wallet) : undefined;
      // Spending on a card counts at the rate the card was loaded at, unless the card amount is known
      const rate = card && e.charged == null ? rates.get(card.name) : undefined;
      const owner = card && travelers.includes(card.owner) ? card.owner : undefined;
      return {
        id: e.id,
        title: e.title,
        category: normCategory(e.category),
        amount: e.amount,
        currency: e.currency,
        converted: e.charged != null ? convert(e.charged, e.chargedCurrency ?? tripCurrency) : rate != null ? e.amount * rate : convert(e.amount, e.currency),
        date: e.date,
        paidBy: owner ?? (e.paidBy && travelers.includes(e.paidBy) ? e.paidBy : travelers[0]),
        splitWith: e.shares ? Object.keys(e.shares).filter((t) => travelers.includes(t)) : e.splitWith?.filter((t) => travelers.includes(t)).length ? e.splitWith.filter((t) => travelers.includes(t)) : travelers,
        shares: e.shares,
        expense: e,
      };
    });
  for (const r of state.reservations) {
    if (!r.cost) continue;
    const cur = r.costCurrency ?? tripCurrency;
    lines.push({
      id: `res:${r.id}`,
      title: r.title,
      category: normCategory(r.costCategory ?? RES_CATEGORY[r.type]),
      amount: r.cost,
      currency: cur,
      converted: convert(r.cost, cur),
      date: r.startDate,
      ...people(r, travelers),
      fromReservation: r,
    });
  }
  for (const it of state.items) {
    if (it.cost == null || it.section.startsWith("draft:")) continue; // drafts are ideas, not spending
    const cur = it.costCurrency ?? tripCurrency;
    lines.push({
      id: `item:${it.id}`,
      title: it.name,
      category: normCategory(it.costCategory ?? itemCategory(it.category)),
      amount: it.cost,
      currency: cur,
      converted: convert(it.cost, cur),
      date: it.section.startsWith("day:") ? it.section.slice(4) : undefined,
      ...people(it, travelers),
      fromItem: true,
      item: it,
    });
  }
  return sortByItinerary(lines, state);
}

/**
 * Chronological, the way the trip happens: by date, then by time of day. Stops without a time
 * take the time of a neighbouring stop, so a day reads in itinerary order; untimed bookings close
 * the day. Undated last.
 */
function sortByItinerary(lines: Line[], state: TripState): Line[] {
  const pos = new Map<string, { idx: number; time: string }>();
  const byDay = new Map<string, Item[]>();
  for (const it of state.items) if (it.section.startsWith("day:")) (byDay.get(it.section) ?? byDay.set(it.section, []).get(it.section)!).push(it);
  for (const items of byDay.values()) {
    items.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
    // untimed stops take the previous stop's time, else the next one's, else midday
    const next: string[] = [];
    for (let i = items.length - 1, t = "12:00"; i >= 0; i--) next[i] = t = items[i].startTime ?? t;
    let carry = "";
    items.forEach((it, idx) => {
      if (it.startTime) carry = it.startTime;
      pos.set(it.id, { idx, time: carry || next[idx] });
    });
  }
  const key = (l: Line) => {
    const p = l.item ? pos.get(l.item.id) : undefined;
    // bookings without a time (e.g. a hotel) go at the end of their day
    const time = p?.time ?? l.fromReservation?.startTime ?? "23:59";
    return { date: l.date ?? "9999-99-99", time, idx: p?.idx ?? -1, created: l.expense?.createdAt ?? l.fromReservation?.createdAt ?? 0 };
  };
  return lines
    .map((l) => ({ l, k: key(l) }))
    .sort((a, b) => a.k.date.localeCompare(b.k.date) || a.k.time.localeCompare(b.k.time) || a.k.idx - b.k.idx || a.k.created - b.k.created)
    .map((x) => x.l);
}

// OSM / Google-ish place types → budget categories, for costs typed on itinerary stops
const RULES: [RegExp, ExpenseCategory][] = [
  [/bar|pub|wine|brewery|beer|cocktail|izakaya|night ?club|sake/i, "drinks"],
  [/restaurant|cafe|café|food|bakery|ramen|sushi|meal|lunch|dinner|breakfast|dessert|ice cream|cheesecake|confection/i, "food"],
  [/supermarket|grocery|convenience|greengrocer/i, "groceries"],
  [/fuel|gas station|petrol|charging/i, "gas"],
  [/car rental|car$|rental/i, "car"],
  [/hotel|guest ?house|hostel|motel|apartment|lodg|ryokan|camp/i, "lodging"],
  [/airport|aerodrome|terminal/i, "flights"],
  [/station|ferry|bus|train|tram|subway|metro|taxi|parking/i, "transit"],
  [/shop|market|mall|store|boutique|department|gift/i, "shopping"],
  [/museum|castle|temple|shrine|monument|memorial|attraction|viewpoint|gallery|historic|church|cathedral|palace|tower|garden|park|waterfall|mountain|beach|national/i, "sightseeing"],
];
function itemCategory(category?: string): ExpenseCategory {
  if (!category) return "activities";
  return RULES.find(([re]) => re.test(category))?.[1] ?? "activities";
}

/** The budget line for one stop's cost (for opening its cost details from the itinerary). */
export function lineForItem(it: Item, state: TripState): Line {
  const travelers = travelersOf(state);
  const cur = it.costCurrency ?? state.meta.currency ?? "CAD";
  return {
    id: `item:${it.id}`,
    title: it.name,
    category: normCategory(it.costCategory ?? itemCategory(it.category)),
    amount: it.cost ?? 0,
    currency: cur,
    converted: null,
    ...people(it, travelers),
    fromItem: true,
    item: it,
  };
}

/** A prepaid card's money: what was loaded, what it cost in the trip currency, what's been spent, and what's left. */
export interface WalletSummary {
  name: string;
  owner: string;
  currency: string;
  /** Money loaded, in the card's currency. */
  loaded: number;
  /** What the loaded money cost in the trip currency; undefined when a top-up has no rate yet. */
  loadedCost?: number;
  /** Spending on the card (top-ups excluded; balance corrections included), in the card's currency. */
  spent: number;
  /** Still on the card (loaded − spent). Not counted as spending. */
  balance: number;
  /** Trip currency per unit of the card's currency, from the top-ups. Undefined until something is loaded. */
  rate?: number;
  /** Top-ups, newest first. */
  topups: Expense[];
  /** Spending on the card, newest first. */
  spends: Expense[];
}

/**
 * Every prepaid card on the trip. Money is only summed in the card's own currency: an expense or
 * top-up in another currency is left out of the card's totals (the UI sets the currency to the card's).
 */
export function walletSummary(state: TripState, convert: (a: number, c: string) => number | null): WalletSummary[] {
  return (state.meta.wallets ?? []).map((w) => {
    const mine = state.expenses.filter((e) => e.wallet === w.name && e.currency === w.currency);
    const topups = mine.filter((e) => e.walletKind === "topup");
    const spends = mine.filter((e) => e.walletKind !== "topup");
    const loaded = topups.reduce((a, e) => a + e.amount, 0);
    const costs = topups.map((e) => (e.charged != null ? e.charged : convert(e.amount, w.currency)));
    const loadedCost = costs.every((c) => c != null) ? costs.reduce((a, c) => a + (c ?? 0), 0) : undefined;
    const spent = spends.reduce((a, e) => a + e.amount, 0);
    return {
      name: w.name,
      owner: w.owner,
      currency: w.currency,
      loaded,
      loadedCost,
      spent,
      balance: loaded - spent,
      rate: loaded && loadedCost != null ? loadedCost / loaded : undefined,
      topups,
      spends,
    };
  });
}

/** Trip currency per unit of each card's currency, for the cards that have been loaded. */
export function walletRates(state: TripState, convert: (a: number, c: string) => number | null): Map<string, number> {
  const out = new Map<string, number>();
  for (const w of walletSummary(state, convert)) if (w.rate != null) out.set(w.name, w.rate);
  return out;
}

/** What the card really charged per unit of the receipt currency (card total ÷ receipt total). */
export function cardRate(e: { amount: number; charged?: number }): number | undefined {
  return e.charged != null && e.amount ? e.charged / e.amount : undefined;
}

export const travelersOf = (state: TripState) => (state.meta.travelers?.length ? state.meta.travelers : ["Me"]);

export function totals(lines: Line[]) {
  const byCategory = new Map<ExpenseCategory, number>();
  let total = 0;
  let unconverted = 0;
  for (const l of lines) {
    if (l.converted == null) {
      unconverted++;
      continue;
    }
    total += l.converted;
    byCategory.set(l.category, (byCategory.get(l.category) ?? 0) + l.converted);
  }
  return { total, byCategory: [...byCategory.entries()].sort((a, b) => b[1] - a[1]), unconverted };
}

/** One person's part of a line, in trip currency (even split, or their receipt items). */
export function shareOf(l: Line, t: string): number {
  if (l.converted == null) return 0;
  if (l.shares) {
    const sum = Object.values(l.shares).reduce((a, b) => a + b, 0);
    return sum ? (l.converted * (l.shares[t] ?? 0)) / sum : 0;
  }
  return l.splitWith.includes(t) ? l.converted / l.splitWith.length : 0;
}

export interface LedgerRow {
  line: Line;
  title: string;
  date?: string;
  paidBy: string;
  /** + = the debtor owes the creditor this much, − = the creditor owes the debtor. */
  amount: number;
  /** The unsigned part of the line that belongs to whoever isn't the payer. */
  share: number;
  /** Receipt split by item: that person's items, in trip currency, adding up to `share`. */
  items?: { name: string; amount: number }[];
}

/** One person's items on a by-item receipt, scaled so they add up to their share (tax and tip included). */
function itemsOf(l: Line, who: string, share: number): { name: string; amount: number }[] | undefined {
  const e = l.expense;
  if (!l.shares || !e?.receipt?.items?.length) return undefined;
  const costs = lineCosts(e.receipt, e.amount); // same spread that sharesByItem used for `shares`
  const raw = e.receipt.items.map((it, k) => (it.who?.includes(who) ? costs[k] / it.who.length : 0));
  const sum = raw.reduce((a, b) => a + b, 0);
  if (!sum) return undefined;
  return e.receipt.items.flatMap((it, k) => (raw[k] > 0 ? [{ name: it.name, amount: (share * raw[k]) / sum }] : []));
}

/** Every line that moves money between two people, with how much each one is. */
export function ledgerBetween(lines: Line[], debtor: string, creditor: string) {
  const rows: LedgerRow[] = [];
  for (const l of lines) {
    if (l.converted == null || l.splitWith.length === 0) continue;
    let amount: number;
    let owner: string;
    if (l.paidBy === creditor && l.splitWith.includes(debtor)) {
      owner = debtor;
      amount = shareOf(l, debtor);
    } else if (l.paidBy === debtor && l.splitWith.includes(creditor)) {
      owner = creditor;
      amount = -shareOf(l, creditor);
    } else continue;
    if (Math.abs(amount) < 0.005) continue;
    const share = Math.abs(amount);
    rows.push({ line: l, title: l.title, date: l.date, paidBy: l.paidBy, amount, share, items: itemsOf(l, owner, share) });
  }
  rows.sort((a, b) => (a.date ?? "9999-99-99").localeCompare(b.date ?? "9999-99-99") || a.title.localeCompare(b.title));
  const direct = rows.reduce((sum, r) => sum + r.amount, 0);
  return { rows, direct };
}

/** Net balance per traveler (+ = is owed) and the fewest transfers to settle up. */
export function settleUp(lines: Line[], travelers: string[]) {
  const bal = new Map(travelers.map((t) => [t, 0]));
  for (const l of lines) {
    if (l.converted == null || l.splitWith.length === 0) continue;
    bal.set(l.paidBy, (bal.get(l.paidBy) ?? 0) + l.converted);
    for (const t of l.splitWith) bal.set(t, (bal.get(t) ?? 0) - shareOf(l, t));
  }
  const creditors = [...bal].filter(([, v]) => v > 0.005).sort((a, b) => b[1] - a[1]);
  const debtors = [...bal].filter(([, v]) => v < -0.005).sort((a, b) => a[1] - b[1]);
  const transfers: { from: string; to: string; amount: number }[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amt = Math.min(-debtors[i][1], creditors[j][1]);
    transfers.push({ from: debtors[i][0], to: creditors[j][0], amount: amt });
    debtors[i][1] += amt;
    creditors[j][1] -= amt;
    if (debtors[i][1] > -0.005) i++;
    if (creditors[j][1] < 0.005) j++;
  }
  return { balances: [...bal], transfers };
}
