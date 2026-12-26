import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { memoLatest } from "../lib/memo";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CopyText } from "./motion";
import { BedDouble, Car, Check, ChevronDown, Clock, Columns3, Eye, ExternalLink, GitBranch, PenLine, ListChecks, MapPin, Pencil, Plus, ReceiptText, StickyNote, Trash2 } from "lucide-react";
import type { Item, Reservation } from "../lib/trips";
import { RES_ICON } from "./Reservations";
import { LiveLine, LiveTag } from "./LiveFlight";
import { GotItContext, UpdatedPill } from "./ChangedBooking";
import { LegChip } from "./LegChip";
import { formatDistance, formatDuration, type LegState, type TravelMode } from "../lib/routing";
import { googleMapsLink, type PlaceResult } from "../lib/photon";
import { formatDayHeading, formatDayShort } from "../lib/dates";
import { ItemCard, PinMarker, TITLE_ACTIONS, chip as timeChip } from "./ItemCard";
import { ChipScroller } from "./ChipScroller";
import { WalkButton } from "./WalkButton";
import { walkable } from "../lib/walkTargets";
import { fmtTime, TimeField } from "./TimeField";
import { RichText } from "./RichText";
import { goesTo, isRideStop, isSplitDay, legsVisibleTo, segmentsOf, stopLabels, withRides, type Segment } from "../lib/branches";
import { chipPin, hhmm, placeChips, toMin, type DayChip } from "../lib/dayChips";
import { WhoChips } from "./WhoChips";
import { PlaceSearch } from "./PlaceSearch";
import type { SectionTarget } from "./SectionPicker";
import { Popover } from "./DatePicker";
import { DAY_SWATCHES } from "../lib/colors";
import { HexColorInput, HexColorPicker } from "react-colorful";

export interface SectionInfo {
  key: string;
  kind: "day" | "list";
  title?: string;
  listId?: string;
  date?: string;
  dayNumber?: number;
  color: string;
  items: Item[];
  readonlyTitle?: boolean;
  /** Where edits land: the day itself, or the draft being viewed ("draft:<id>"). */
  writeKey?: string;
  /** Days with drafts: the day's plan (id undefined) and each draft, plus the one shown. */
  versions?: { id?: string; name: string }[];
  draftId?: string;
  /** Days with rides: the auto times of each drop-off and pick-up, by its id (see branches.withRides). */
  rideTimes?: Map<string, Pick<Item, "startTime" | "endTime" | "rideWait" | "rideLate">>;
}

interface Props {
  info: SectionInfo;
  focused: boolean;
  readOnly?: boolean;
  currency?: string;
  chips?: DayChip[];
  /** Bookings in the day as small pills (default look) or slim cards lined up with the stops. */
  chipStyle?: "pill" | "card";
  /** Incoming leg per item id (days only). */
  legs?: Map<string, { mode: TravelMode; state?: LegState; from: [number, number]; to: [number, number]; label?: string; who?: string[]; buffer?: number }>;
  searchContext?: string;
  onLegMode?: (itemId: string, mode: TravelMode) => void;
  onLegBuffer?: (legId: string, min: number | undefined) => void;
  /** First paint only: show the header and leave room; the stops render a moment later. */
  deferred?: boolean;
  onChipClick?: (r: Reservation) => void;
  selectedId: string | null;
  near?: [number, number];
  countryCode?: string;
  onFocus: () => void;
  onSelect: (id: string) => void;
  onRename?: (title: string) => void;
  /** Lists only: delete this section and its items. */
  onDeleteSection?: () => void;
  /** index: insert before the item at that position (from the "+" between stops); omitted = append. startTime: set by a "+" between bookings so the new item slots there. */
  onAddPlace: (p: PlaceResult, index?: number, startTime?: string) => void;
  onAddNote: (text: string, index?: number, startTime?: string) => void;
  onAddChecklist?: (index?: number, startTime?: string) => void;
  /** Add a rest stop at the day's hotel (the "+" menu and the add row offer it), named hotelName. */
  onAddHotel?: (index?: number, startTime?: string) => void;
  hotelName?: string;
  onChange: (id: string, patch: Partial<Item>) => void;
  onDelete: (id: string) => void;
  checked?: Set<string>;
  onCheck?: (id: string, checked: boolean, shift: boolean) => void;
  targets?: SectionTarget[];
  onMoveTo?: (id: string, section: string) => void;
  /** Days/lists each stop is on (copies included), by item id. Data, not a function, so a day redraws when its stops' copies change elsewhere. */
  placedIn?: Map<string, string[]>;
  onToggleSection?: (id: string, section: string) => void;
  onCostDetails?: (id: string) => void;
  subtitle?: string;
  onSubtitle?: (text: string) => void;
  /** Days: pick this day's colour (undefined resets to the default). */
  onColor?: (hex: string | undefined) => void;
  /** Day drafts: start one from what's shown, switch which plan is shown, compare them all. */
  onFork?: () => void;
  onVersion?: (draftId: string | undefined) => void;
  onCompare?: () => void;
  onUseDraft?: () => void;
  /** Auto stop times (Settings → Stop times: Auto): per stop how long, and when the day starts. */
  autoTimes?: Map<string, { stay: number; isDefault: boolean; nextDay: boolean }>;
  onStay?: (itemId: string, min: number | undefined) => void;
  onReceipt?: (itemId: string, f: File) => void;
  receiptsLabel?: (itemId: string) => string | undefined;
  /** A booking's receipts chip, by the booking's ids (its copies'). */
  bookingReceipts?: (resIds: string[]) => string | undefined;
  /** The trip's people, for "who goes here" on a day's stops. */
  people?: string[];
  /** Saved collapsed state (trip-wide) and how to change it. */
  collapsed?: boolean;
  onCollapsed?: (collapsed: boolean) => void;
  dayStart?: { value: string; isDefault: boolean; landed?: string; onChange?: (t: string | undefined) => void };
  /** Split days: whose view is shown (undefined = everyone), and choosing one. */
  viewing?: string;
  onViewing?: (person: string | undefined) => void;
  /** Stops and bookings switched on for a walking area (ids; bookings' copies included), and the eye toggle. */
  walkOn?: Set<string>;
  onToggleWalk?: (id: string) => void;
}

type Chips = NonNullable<Props["chips"]>;
type Chip = Chips[number];
/** A "+" gap is keyed by the stop index it sits before (number) or by its booking, `chip:<stop>:<booking>`. */
type GapKey = number | string;
/** The "+" above each booking of a day: the bookings of one group (stop index) → the gap above one of them. */
type GapAbove = (g: number, group: Chips) => (c: Chip) => ReactNode;

/**
 * A day or list. The drop target hook re-renders on every drag-state change, so it lives in this
 * thin wrapper; the day itself only re-renders when its own data changed (see memoLatest).
 */
export function Section(p: Props) {
  const { setNodeRef, isOver } = useDroppable({ id: p.info.key });
  return <SectionBody {...p} dropRef={setNodeRef} isOver={isOver} />;
}

const SectionBody = memoLatest(SectionView, "Section");

function SectionView(props: Props & { dropRef: (el: HTMLElement | null) => void; isOver: boolean }) {
  // One person's view shows only the legs that person takes
  const p = { ...props, legs: legsVisibleTo(props.legs, props.viewing) };
  const { info } = p;
  // Collapsed is saved in the trip (everyone sees it collapsed); local only where you can't edit
  const [localOpen, setLocalOpen] = useState(true);
  const open = p.collapsed != null ? !p.collapsed : localOpen;
  const setOpen = (f: (o: boolean) => boolean) => (p.onCollapsed ? p.onCollapsed(!f(open)) : setLocalOpen(f));
  const [insertAt, setInsertAt] = useState<GapKey | null>(null);
  const [menuAt, setMenuAt] = useState<GapKey | null>(null);
  const [subEditing, setSubEditing] = useState(false);
  const canInsert = !p.readOnly && info.key !== "orphan";
  const { dropRef, isOver } = p;
  // A day painted as a placeholder (p.deferred) fills in as soon as it comes near the screen, however it got
  // there (scroll, a restored position, a jump from the day chips), without waiting for the idle fill-in
  const secEl = useRef<HTMLElement | null>(null);
  const setNodeRef = useCallback((n: HTMLElement | null) => ((secEl.current = n), dropRef(n)), [dropRef]);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!p.deferred || near || !secEl.current) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "400px 0px" });
    io.observe(secEl.current);
    return () => io.disconnect();
  }, [p.deferred, near]);
  const deferred = p.deferred && !near;
  const placeCount = info.items.filter((i) => i.kind === "place").length;
  const dayTravel = dayTravelText(p.legs);
  const chipsAt = placeChips(p.chips ?? [], info.items);
  // A split day: the branches side by side, or (viewing one person) just their stops
  const people = info.kind === "day" ? (p.people ?? []) : [];
  const split = isSplitDay(info.items, people);
  const labels = stopLabels(info.items, people, p.viewing, p.chips ?? []);
  // Drop-offs and pick-ups sit on the driver's list only (the riders' rows never show them); the real stops keep their indexes
  const shown = withRides(info.items, people).map((it) => (isRideStop(it) ? { ...it, ...info.rideTimes?.get(it.id) } : it));
  const segments: Segment[] = p.viewing
    ? [{ kind: "shared", items: shown.filter((it) => !isRideStop(it) || (!!p.viewing && goesTo(it, p.viewing))) }]
    : segmentsOf(shown, people);
  const idxOf = new Map(info.items.map((it, i) => [it.id, i]));
  const card = p.chipStyle === "card";
  const wiring = itemWiring(p);
  // A "+" above every booking of a day, so a new item lands between bookings and stops, not only above stops
  const gapAbove: GapAbove | undefined =
    canInsert && info.kind === "day"
      ? (g, group) => (c) => {
          const k = group.indexOf(c);
          // Nothing can come before the morning hotel: a day with no stops that opens with its check-out or stay
          if (g === 0 && k === 0 && info.items.length === 0 && (c.verb === "Check-out" || c.verb === "Staying")) return null;
          // The item directly above the gap: the booking before it, else the stop above
          const stop = g > 0 ? info.items[g - 1] : undefined;
          const startTime = timeForGap(k > 0 ? group[k - 1].time : (stop?.endTime ?? stop?.startTime), c.time);
          return (
            <ChipGap
              gapKey={`chip:${g}:${k}`}
              index={g}
              startTime={startTime}
              pill={!card}
              near={p.near}
              countryCode={p.countryCode}
              menuAt={menuAt}
              setMenuAt={setMenuAt}
              insertAt={insertAt}
              setInsertAt={setInsertAt}
              onAddPlace={p.onAddPlace}
              onAddNote={p.onAddNote}
              onAddChecklist={p.onAddChecklist}
            />
          );
        }
      : undefined;

  /** One stop: numbered by its label, faded when one person's view leaves it out. */
  const stop = (it: Item) => {
    if (isRideStop(it)) return <RideRow key={it.id} item={it} legs={p.legs} readOnly={p.readOnly} onLegMode={p.onLegMode} />;
    const idx = idxOf.get(it.id)!;
    return (
      <StopRow
        key={it.id}
        {...wiring}
        item={it}
        idx={idx}
        number={labels.get(it.id)}
        numbers={labels}
        dimmed={!!p.viewing && it.kind === "place" && !goesTo(it, p.viewing)}
        info={info}
        chipsBefore={chipsAt.get(idx)}
        card={card}
        canInsert={canInsert}
        insertAt={insertAt}
        setInsertAt={setInsertAt}
        menuAt={menuAt}
        setMenuAt={setMenuAt}
        gapAbove={gapAbove}
      />
    );
  };

  return (
    <LegBufferCtx.Provider value={p.onLegBuffer}>
    <HotelCtx.Provider value={!p.readOnly && p.onAddHotel && p.hotelName ? { name: p.hotelName, add: p.onAddHotel } : undefined}>
      <section
        ref={setNodeRef}
        id={`sec-${info.key}`}
        className={`group/section section-lazy scroll-mt-28 border-b border-line/70 py-4 transition-colors last:border-b-0 ${isOver ? "bg-accent/5" : ""}`}
      >
        <SectionHeader
          info={info}
          open={open}
          setOpen={setOpen}
          subEditing={subEditing}
          setSubEditing={setSubEditing}
          dayTravel={dayTravel}
          placeCount={placeCount}
          readOnly={p.readOnly}
          subtitle={p.subtitle}
          onSubtitle={p.onSubtitle}
          onRename={p.onRename}
          onDeleteSection={p.onDeleteSection}
          onColor={p.onColor}
          dayStart={p.dayStart}
          onVersion={p.onVersion}
          onFork={p.onFork}
          onCompare={p.onCompare}
          onUseDraft={p.onUseDraft}
          focused={p.focused}
          onFocus={p.onFocus}
        />
        {split && p.onViewing && <WhoChips people={people} viewing={p.viewing} onViewing={p.onViewing} />}
        {/* Not painted yet (see ItineraryDays): the space its stops will take, so scrolling stays put */}
        {deferred ? (
          <div aria-hidden style={{ height: info.items.length * 132 + (chipsAt.size ? 90 : 40) }} />
        ) : (<>

        {chipsAt.get(0) &&
          (() => {
            const top = chipsAt.get(0)!;
            const gap = gapAbove?.(0, top);
            const rows = (chips: typeof top, insert?: (c: Chip) => ReactNode) => (
              <BookingRows chips={chips} card={card} date={info.date} legs={p.legs} readOnly={p.readOnly} onLegMode={p.onLegMode} onChipClick={p.onChipClick} walkOn={p.walkOn} onToggleWalk={p.onToggleWalk} numbers={labels} color={info.color} insertBefore={insert} sectionKey={info.key} receiptsOf={p.bookingReceipts} />
            );
            // A day with no stops has all its bookings here: the way to tonight's hotel goes just above the check-in
            const checkIn = info.items.length === 0 && p.legs?.has("end") ? top.filter((c) => c.r.type === "lodging" && c.verb === "Check-in") : [];
            return (
              <div className={card ? "mt-2 px-3" : "mt-2"}>
                {checkIn.length ? (
                  <>
                    {rows(top.filter((c) => !checkIn.includes(c)), gap)}
                    {/* The gap above the first check-in goes above the way to it, like the other legs */}
                    {gap?.(checkIn[0])}
                    <LegChips legs={p.legs} id="end" readOnly={p.readOnly} onLegMode={p.onLegMode} />
                    {rows(checkIn, (c) => (c === checkIn[0] ? null : gap?.(c)))}
                  </>
                ) : (
                  rows(top, gap)
                )}
              </div>
            );
          })()}
        {open && (
          <div className="mt-2 space-y-0.5 px-3">
            <SortableContext items={info.items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
              {segments.map((seg, si) =>
                seg.kind === "shared" ? (
                  <Fragment key={seg.items[0]?.id ?? `s${si}`}>{seg.items.map(stop)}</Fragment>
                ) : (
                  <Fragment key={seg.columns[0].items[0].id}>
                    <SplitColumns columns={seg.columns} render={stop} />
                    {segments[si + 1]?.kind === "shared" && <p className="py-1 text-center text-[12px] text-muted">everyone together again ↓</p>}
                  </Fragment>
                ),
              )}
            </SortableContext>
            {/* After the last stop: the other bookings, then the way to tonight's hotel, then the hotel check-in */}
            {(() => {
              const last = info.items.length > 0 ? chipsAt.get(info.items.length) : undefined;
              const endLeg = p.legs?.has("end") && <LegChips legs={p.legs} id="end" readOnly={p.readOnly} onLegMode={p.onLegMode} />;
              const gap = gapAbove?.(info.items.length, last ?? []);
              const rows = (chips: NonNullable<typeof last>, insert?: (c: Chip) => ReactNode) => (
                <div className={card ? "pt-1" : "py-1.5"}>
                  <BookingRows chips={chips} card={card} date={info.date} legs={p.legs} readOnly={p.readOnly} onLegMode={p.onLegMode} onChipClick={p.onChipClick} walkOn={p.walkOn} onToggleWalk={p.onToggleWalk} numbers={labels} color={info.color} insertBefore={insert} sectionKey={info.key} receiptsOf={p.bookingReceipts} />
                </div>
              );
              if (!last)
                // No stops: drawn above the check-in in the top group instead (when there is one)
                return info.items.length === 0 && chipsAt.get(0)?.some((c) => c.r.type === "lodging" && c.verb === "Check-in") ? null : endLeg;
              const rest = last.filter((c) => c.r.type !== "lodging");
              const hotel = last.filter((c) => c.r.type === "lodging");
              return (
                <>
                  {rest.length > 0 && rows(rest, gap)}
                  {/* The gap above the hotel goes above the way to it, like the other legs */}
                  {hotel.length > 0 && gap?.(hotel[0])}
                  {endLeg}
                  {hotel.length > 0 && rows(hotel, (c) => (c === hotel[0] ? null : gap?.(c)))}
                </>
              );
            })()}
            {info.key !== "orphan" && !p.readOnly && <AddRow near={p.near} countryCode={p.countryCode} onAddPlace={p.onAddPlace} onAddNote={p.onAddNote} onAddChecklist={p.onAddChecklist} />}
          </div>
        )}
        </>)}
      </section>
    </HotelCtx.Provider>
    </LegBufferCtx.Provider>
  );
}

/** Sets the extra minutes on a travel leg; provided by each day / list section. */
/** The day's hotel, for "Rest at hotel" in the add menus. */
const HotelCtx = createContext<{ name: string; add: (index?: number, startTime?: string) => void } | undefined>(undefined);
const LegBufferCtx = createContext<((legId: string, min: number | undefined) => void) | undefined>(undefined);

const roundBtn = "grid size-10 shrink-0 place-items-center rounded-full border border-line text-muted transition-colors hover:border-accent hover:text-fg";

/** Day total, like Wanderlog: "2 h 41 min · 182 km" (ground legs only). */
function dayTravelText(legs: Props["legs"]) {
  let secs = 0;
  let metres = 0;
  for (const l of legs?.values() ?? []) {
    if (typeof l.state === "object" && l.state.mode !== "flight") (secs += Math.max(0, (l.state.duration ?? 0) + (l.buffer ?? 0) * 60)), (metres += l.state.distance);
  }
  return secs > 0 ? `${formatDuration(secs)} · ${formatDistance(metres)}` : null;
}

/** The handlers and settings every stop row needs, passed on unchanged. */
type ItemWiring = Pick<
  Props,
  | "legs"
  | "onLegMode"
  | "readOnly"
  | "currency"
  | "searchContext"
  | "near"
  | "countryCode"
  | "selectedId"
  | "onSelect"
  | "onAddPlace"
  | "onAddNote"
  | "onAddChecklist"
  | "onChange"
  | "onDelete"
  | "checked"
  | "onCheck"
  | "targets"
  | "onMoveTo"
  | "placedIn"
  | "onToggleSection"
  | "onCostDetails"
  | "people"
  | "autoTimes"
  | "onStay"
  | "onReceipt"
  | "receiptsLabel"
  | "bookingReceipts"
  | "onChipClick"
  | "walkOn"
  | "onToggleWalk"
>;

function itemWiring(p: Props): ItemWiring {
  return {
    legs: p.legs,
    onLegMode: p.onLegMode,
    readOnly: p.readOnly,
    currency: p.currency,
    searchContext: p.searchContext,
    near: p.near,
    countryCode: p.countryCode,
    selectedId: p.selectedId,
    onSelect: p.onSelect,
    onAddPlace: p.onAddPlace,
    onAddNote: p.onAddNote,
    onAddChecklist: p.onAddChecklist,
    onChange: p.onChange,
    onDelete: p.onDelete,
    checked: p.checked,
    onCheck: p.onCheck,
    targets: p.targets,
    onMoveTo: p.onMoveTo,
    placedIn: p.placedIn,
    onToggleSection: p.onToggleSection,
    onCostDetails: p.onCostDetails,
    people: p.people,
    autoTimes: p.autoTimes,
    onStay: p.onStay,
    onReceipt: p.onReceipt,
    receiptsLabel: p.receiptsLabel,
    bookingReceipts: p.bookingReceipts,
    onChipClick: p.onChipClick,
    walkOn: p.walkOn,
    onToggleWalk: p.onToggleWalk,
  };
}

/** A leg and, when people go separately (each from their own home), theirs: "<key>#1"… */
function legKeysFor(legs: Props["legs"], key: string) {
  return legs ? [...legs.keys()].filter((k) => k === key || k.startsWith(`${key}#`)).sort() : [];
}

/**
 * The leg into a booking that sits between two stops (`res:<id>` for the first copy; a car's
 * drop-off chip is `res:<id>:drop`, its leg out of the drop-off point).
 */
function viaKeyOf(c: { r: Reservation; copies?: Reservation[]; verb?: string }, legs: Props["legs"]) {
  const suffix = c.verb === "Drop off" ? ":drop" : "";
  return (c.copies ?? [c.r]).map((x) => `res:${x.id}${suffix}`).find((k) => legs?.has(k));
}

function LegChips({ legs, id, readOnly, onLegMode }: { legs: Props["legs"]; id: string; readOnly?: boolean; onLegMode?: Props["onLegMode"] }) {
  const onBuffer = useContext(LegBufferCtx);
  const column = useContext(ColumnWhoCtx);
  return legKeysFor(legs, id).map((k) => {
    const l = legs!.get(k)!;
    let label = l.label;
    for (const n of column ?? []) if (label === n) label = undefined;
    else if (label?.startsWith(`${n} · `)) label = label.slice(n.length + 3);
    return <LegChip key={k} mode={l.mode} state={l.state} readOnly={readOnly} onMode={(m) => onLegMode?.(k, m)} from={l.from} to={l.to} label={label} buffer={l.buffer} onBuffer={readOnly || !onBuffer ? undefined : (b) => onBuffer(k, b)} />;
  });
}

/** The drop target of a booking: a stop dropped here is anchored to it (it waits for the booking). */
// `|<n>` keeps ids unique when one booking shows twice in a day (a train's departure and arrival)
const afterId = (sectionKey: string, c: Chip, n: number) => `after:${sectionKey}:${c.r.id}|${n}`;

function AfterBooking({ dropId, disabled, children }: { dropId: string; disabled?: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: dropId, disabled });
  return (
    <div ref={setNodeRef} className="relative">
      {children}
      {isOver && <div className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-accent" />}
    </div>
  );
}

/** The bookings lined up in a day: slim cards, or small pills. A numbered booking has its stop pin, as the stops do. */
function BookingRows({
  chips,
  card,
  date,
  legs,
  readOnly,
  onLegMode,
  onChipClick,
  walkOn,
  onToggleWalk,
  insertBefore,
  numbers,
  color,
  sectionKey,
  receiptsOf,
}: {
  chips: Chips;
  card: boolean;
  date?: string;
  legs: Props["legs"];
  readOnly?: boolean;
  onLegMode?: Props["onLegMode"];
  onChipClick?: (r: Reservation) => void;
  walkOn?: Set<string>;
  onToggleWalk?: (id: string) => void;
  /** The "+" above a booking; drawn above its leg chips so the legs stay on the booking. */
  insertBefore?: (c: Chip) => ReactNode;
  /** The day's numbers (by stop id and booking pin id); a numbered booking shows its pin. */
  numbers?: Map<string, string>;
  /** The day's colour (its stop pins'). */
  color: string;
  /** The section the bookings are in: a stop dropped on a booking is anchored to it (`after:<section>:<booking>`). */
  sectionKey: string;
  /** A booking's receipts chip (the card variant), by the booking's ids. */
  receiptsOf?: (resIds: string[]) => string | undefined;
}) {
  const onGotIt = useContext(GotItContext) ?? undefined;
  const numberOf = (c: Chip) => numbers?.get(chipPin(c)?.id ?? "");
  return card ? (
    <div className="space-y-0.5">
      {chips.map((c, i) => {
        const depKey = c.r.type === "flight" && c.r.startDate === date ? `dep:${c.r.title}|${c.r.startDate}` : "";
        const viaKey = viaKeyOf(c, legs);
        const n = numberOf(c);
        const receipts = receiptsOf?.((c.copies ?? [c.r]).map((x) => x.id));
        return (
          <div key={`${c.r.id}-${i}`}>
            {insertBefore?.(c)}
            {depKey && <LegChips legs={legs} id={depKey} readOnly={readOnly} onLegMode={onLegMode} />}
            {viaKey && <LegChips legs={legs} id={viaKey} readOnly={readOnly} onLegMode={onLegMode} />}
            {/* Same columns and card as a stop: the stop's pin (or an empty column), then the card */}
            <AfterBooking dropId={afterId(sectionKey, c, i)} disabled={readOnly}>
              <div className="group relative flex items-start gap-2 py-1">
                {n ? (
                  <div className="relative mt-2.5 w-7 shrink-0">
                    <PinMarker color={color} label={n} />
                  </div>
                ) : (
                  <div className="w-7 shrink-0" />
                )}
                <div
                  data-res={(c.copies ?? [c.r]).map((x) => x.id).join(" ")}
                  role="button"
                  tabIndex={0}
                  onClick={() => onChipClick?.(c.r)}
                  onKeyDown={(e) => e.key === "Enter" && onChipClick?.(c.r)}
                  className="@container flex min-w-0 flex-1 cursor-pointer gap-3 rounded-xl border border-line/70 bg-surface p-3 transition-colors hover:border-line hover:bg-surface-2/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[17px] leading-snug font-bold">{c.r.title}</p>
                      <BookingActions r={c.r} walk={walkFor(c, walkOn, onToggleWalk)} onEdit={onChipClick && (() => onChipClick(c.r))} className={`${TITLE_ACTIONS} @max-sm:hidden`} />
                    </div>
                    <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-sm text-muted">
                      <span className="shrink-0 [&>svg]:size-3.5">{RES_ICON[c.r.type]}</span>
                      <span className="truncate">
                        {[c.verb ?? c.label, c.people ? `${c.people} people` : ""].filter(Boolean).join(" · ")}
                        {/* Confirmation numbers: tap to copy (handy at a check-in desk) */}
                        {[...new Set((c.copies ?? [c.r]).map((x) => x.confirmation).filter((x): x is string => !!x))].map((x) => (
                          <span key={x}>
                            {" · "}
                            <CopyText value={x}>#{x}</CopyText>
                          </span>
                        ))}
                      </span>
                    </p>
                    <LiveLine r={c.r} className="text-[13px]" />
                    <UpdatedPill r={c.r} onGotIt={onGotIt} />
                    {c.clock && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5 text-[13px] font-semibold">
                        <span className={timeChip}>
                          <Clock className="size-3.5 text-accent" />{" "}
                          {c.r.endTime && (c.verb === "Reservation" || c.verb === "Booking") ? `${fmtTime(c.clock)} – ${fmtTime(c.r.endTime)}` : fmtTime(c.clock)}
                        </span>
                      </div>
                    )}
                    {receipts && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5 text-[13px] font-semibold">
                        <span className={timeChip} title="Receipts linked to this booking (Budget → Receipts)">
                          <ReceiptText className="size-3.5 text-accent" /> {receipts}
                        </span>
                      </div>
                    )}
                    <BookingNotes copies={c.copies ?? [c.r]} verb={c.verb} />
                    <BookingActions r={c.r} walk={walkFor(c, walkOn, onToggleWalk)} onEdit={onChipClick && (() => onChipClick(c.r))} className="mt-2 hidden justify-end @max-sm:flex" />
                  </div>
                </div>
              </div>
            </AfterBooking>
          </div>
        );
      })}
    </div>
  ) : (
    <div className="flex flex-col items-start gap-1.5 pl-9">
      {chips.map((c, i) => {
        // The trip to the airport sits right before the flight it's for
        const depKey = c.r.type === "flight" && c.r.startDate === date ? `dep:${c.r.title}|${c.r.startDate}` : "";
        const viaKey = viaKeyOf(c, legs);
        const n = numberOf(c);
        const pill = (
          <AfterBooking dropId={afterId(sectionKey, c, i)} disabled={readOnly}>
            <button data-res={(c.copies ?? [c.r]).map((x) => x.id).join(" ")} onClick={() => onChipClick?.(c.r)} className="flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1.5 text-[13px] font-semibold text-muted hover:text-fg">
              <span className="[&>svg]:size-3.5">{RES_ICON[c.r.type]}</span>
              {c.label}
              <LiveTag r={c.r} />
              <UpdatedPill r={c.r} onGotIt={onGotIt} />
            </button>
          </AfterBooking>
        );
        return (
          <div key={`${c.r.id}-${i}`} className="flex flex-col items-start gap-1.5">
            {insertBefore?.(c)}
            {depKey && legKeysFor(legs, depKey).length > 0 && (
              <div className="-ml-6">
                <LegChips legs={legs} id={depKey} readOnly={readOnly} onLegMode={onLegMode} />
              </div>
            )}
            {viaKey && legKeysFor(legs, viaKey).length > 0 && (
              <div className="-ml-6">
                <LegChips legs={legs} id={viaKey} readOnly={readOnly} onLegMode={onLegMode} />
              </div>
            )}
            {/* A numbered booking: its stop pin on the left, in the stops' column */}
            {n ? (
              <div className="-ml-6 flex items-center gap-1.5">
                <PinMarker color={color} label={n} />
                {pill}
              </div>
            ) : (
              pill
            )}
          </div>
        );
      })}
    </div>
  );
}

interface HeaderProps extends Pick<Props, "readOnly" | "subtitle" | "onSubtitle" | "onRename" | "onDeleteSection" | "onColor" | "dayStart" | "onVersion" | "onFork" | "onCompare" | "onUseDraft" | "focused" | "onFocus"> {
  info: SectionInfo;
  open: boolean;
  setOpen: (f: (o: boolean) => boolean) => void;
  subEditing: boolean;
  setSubEditing: (b: boolean) => void;
  dayTravel: string | null;
  placeCount: number;
}

/** Chevron, colour dot, title and subheading, day start, plan tabs, and the stats and buttons on the right. */
function SectionHeader(p: HeaderProps) {
  const { info } = p;
  const extras = p.subtitle || p.subEditing || (p.dayStart && info.items.some((i) => i.kind === "place")) || (info.versions && info.versions.length > 1);
  return (
    <>
      {/* The title row sticks under the tab bar while its day scrolls by; the details below it scroll away */}
      <div className="sticky top-[calc(var(--tabs-h,0px)-1px)] z-20 -mt-4 flex items-center gap-2 bg-bg py-2.5 pr-3 pl-2">
        <button onClick={() => p.setOpen((o) => !o)} className="text-muted hover:text-fg" aria-label={p.open ? "Collapse" : "Expand"}>
          <ChevronDown className={`size-4 transition-transform ${p.open ? "" : "-rotate-90"}`} />
        </button>
        {p.onColor ? <ColorDot color={info.color} onPick={p.onColor} /> : <span className="size-2.5 shrink-0 rounded-full" style={{ background: info.color }} />}
        <div className="min-w-0 flex-1">
          <SectionTitle info={info} readOnly={p.readOnly} onRename={p.onRename} />
        </div>
        <SectionActions
          dayTravel={p.dayTravel}
          placeCount={p.placeCount}
          subtitle={p.subtitle}
          readOnly={p.readOnly}
          onSubtitle={p.onSubtitle}
          subEditing={p.subEditing}
          setSubEditing={p.setSubEditing}
          onFork={p.onFork}
          multiVersion={!!info.versions && info.versions.length > 1}
          focused={p.focused}
          onFocus={p.onFocus}
          onDelete={p.readOnly ? undefined : p.onDeleteSection}
        />
      </div>
      {extras && (
        <div className="min-w-0 pr-3 pl-[46px]">
          <Subheading value={p.subtitle} onSave={p.readOnly ? undefined : p.onSubtitle} editing={p.subEditing} setEditing={p.setSubEditing} />
          {p.dayStart && info.items.some((i) => i.kind === "place") && <DayStartRow dayStart={p.dayStart} />}
          {info.versions && info.versions.length > 1 && (
            <VersionTabs
              versions={info.versions}
              draftId={info.draftId}
              onVersion={p.onVersion}
              onFork={p.onFork}
              onCompare={p.onCompare}
              onUseDraft={p.onUseDraft}
            />
          )}
        </div>
      )}
    </>
  );
}

function SectionTitle({ info, readOnly, onRename }: { info: SectionInfo; readOnly?: boolean; onRename?: (title: string) => void }) {
  if (info.kind === "day")
    return (
      <h3 className="truncate font-display text-[21px]">
        <span className="font-semibold text-muted">Day {info.dayNumber} · </span>
        {/* The full weekday and month don't fit beside the buttons on a phone */}
        <span className="md:hidden">{formatDayShort(info.date!)}</span>
        <span className="max-md:hidden">{formatDayHeading(info.date!)}</span>
      </h3>
    );
  if (info.readonlyTitle || !onRename || readOnly) return <h3 className="truncate font-display text-[21px]">{info.title}</h3>;
  return (
    <input
      key={info.title}
      defaultValue={info.title}
      onBlur={(e) => e.target.value.trim() && e.target.value !== info.title && onRename!(e.target.value.trim())}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      className="w-full bg-transparent font-display text-[21px] outline-none"
    />
  );
}

function DayStartRow({ dayStart }: { dayStart: NonNullable<Props["dayStart"]> }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
      <span>Day starts</span>
      <TimeField
        value={dayStart.value}
        onChange={(t) => dayStart.onChange?.(t)}
        disabled={!dayStart.onChange}
        className={`rounded-full border border-line px-2.5 py-0.5 font-semibold ${dayStart.isDefault ? "[&]:text-muted" : ""} hover:border-accent/60`}
      />
      {dayStart.landed && dayStart.landed > dayStart.value && <span>· after you land at {fmtTime(dayStart.landed)}</span>}
    </div>
  );
}

/** The day's plan and its drafts as tabs, with the buttons to add, compare and use one. */
function VersionTabs({
  versions,
  draftId,
  onVersion,
  onFork,
  onCompare,
  onUseDraft,
}: {
  versions: NonNullable<SectionInfo["versions"]>;
  draftId?: string;
  onVersion?: Props["onVersion"];
  onFork?: Props["onFork"];
  onCompare?: Props["onCompare"];
  onUseDraft?: Props["onUseDraft"];
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Plans for this day">
      {versions.map((v) => {
        const on = v.id === draftId;
        return (
          <button
            key={v.id ?? "main"}
            title={v.id ? "Draft" : "The day's plan"}
            role="tab"
            aria-selected={on}
            onClick={() => onVersion?.(v.id)}
            className={`flex max-w-[160px] items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-semibold transition-colors ${
              on ? "border-accent/50 bg-accent/15 text-accent" : "border-line text-muted hover:text-fg"
            }`}
          >
            {v.id ? <GitBranch className="size-3 shrink-0" /> : <Check className="size-3 shrink-0" aria-label="Day's plan" />}
            <span className="truncate">{v.name}</span>
          </button>
        );
      })}
      {onFork && (
        <button onClick={onFork} title="New draft from the plan shown" aria-label="New draft" className="grid size-7 place-items-center rounded-full border border-dashed border-line text-muted hover:border-accent/60 hover:text-accent">
          <Plus className="size-3.5" />
        </button>
      )}
      <button onClick={onCompare} className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold text-muted hover:bg-surface-2 hover:text-fg">
        <Columns3 className="size-3.5" /> Compare
      </button>
      {draftId && onUseDraft && (
        <button onClick={onUseDraft} className="rounded-full bg-accent px-2.5 py-1 text-[12px] font-bold text-on-accent">
          Use this plan
        </button>
      )}
    </div>
  );
}

/** One row, centred on the 28px buttons, level with the title's first line. */
function SectionActions({
  dayTravel,
  placeCount,
  subtitle,
  readOnly,
  onSubtitle,
  subEditing,
  setSubEditing,
  onFork,
  multiVersion,
  focused,
  onFocus,
  onDelete,
}: {
  dayTravel: string | null;
  placeCount: number;
  subtitle?: string;
  readOnly?: boolean;
  onSubtitle?: (text: string) => void;
  subEditing: boolean;
  setSubEditing: (b: boolean) => void;
  onFork?: () => void;
  multiVersion: boolean;
  focused: boolean;
  onFocus: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-1.5 text-xs text-muted tabular-nums">
      {dayTravel && <span className="max-sm:hidden">{dayTravel}</span>}
      {dayTravel && placeCount > 0 && <span className="max-sm:hidden">·</span>}
      {placeCount > 0 && <span className="mr-1">{placeCount} {placeCount === 1 ? "pin" : "pins"}</span>}
      {!subtitle && !readOnly && onSubtitle && !subEditing && (
        <button
          onClick={() => setSubEditing(true)}
          className="grid size-7 place-items-center rounded-md text-muted opacity-0 transition-opacity group-hover/section:opacity-100 hover:bg-surface-2 hover:text-fg focus-visible:opacity-100 max-md:opacity-60"
          title="Add a subheading (e.g. the city)"
          aria-label="Add a subheading"
        >
          <PenLine className="size-3.5" />
        </button>
      )}
      {onFork && !multiVersion && (
        <button
          onClick={onFork}
          className="grid size-7 place-items-center rounded-md text-muted opacity-0 transition-opacity group-hover/section:opacity-100 hover:bg-surface-2 hover:text-fg focus-visible:opacity-100 max-md:opacity-60"
          title="Try another plan for this day (draft)"
          aria-label="New draft of this day"
        >
          <GitBranch className="size-3.5" />
        </button>
      )}
      {onDelete && (
        <button
          onClick={onDelete}
          className="grid size-7 place-items-center rounded-md text-muted opacity-0 transition-opacity group-hover/section:opacity-100 hover:bg-surface-2 hover:text-red-400 focus-visible:opacity-100 max-md:opacity-60"
          title="Delete section"
          aria-label="Delete section"
        >
          <Trash2 className="size-3.5" />
        </button>
      )}
      <button
        onClick={onFocus}
        className={`grid size-7 place-items-center rounded-md transition-colors ${
          focused ? "bg-accent/15 text-accent" : "text-muted hover:bg-surface-2 hover:text-fg"
        }`}
        title={focused ? "Show all on map" : "Show only this on map"}
      >
        <Eye className="size-3.5" />
      </button>
    </div>
  );
}

/** Branches of a split day, side by side: each column is a fixed width, and the row scrolls sideways when they don't fit. */
function SplitColumns({ columns, render }: { columns: { who: string[]; items: Item[] }[]; render: (it: Item) => ReactNode }) {
  return (
    // No mouse drag or wheel here: the cards inside are draggable and the page must still scroll over them
    <ChipScroller dragScroll={false} wheelScroll={false} innerClassName="flex items-start gap-2 snap-x" labels={{ prev: "Earlier branch", next: "Later branch" }}>
      {columns.map((c) => (
        // Left padding leaves room for the cards' drag handles, which hang left of the pin
        <div key={c.who.join("|")} className="w-[min(380px,86%)] shrink-0 snap-start min-w-0 rounded-xl border border-dashed border-line py-2 pr-2 pl-6">
          <p className="mb-1 text-[11px] font-bold tracking-wider text-muted uppercase">{c.who.join(", ")}</p>
          <ColumnWhoCtx.Provider value={c.who}>{c.items.map(render)}</ColumnWhoCtx.Provider>
        </div>
      ))}
    </ChipScroller>
  );
}

/** The people a split-day column belongs to: legs inside it drop their name (the column already says it). */
const ColumnWhoCtx = createContext<string[] | undefined>(undefined);

/** "Manish, Nishi & Arshiya" */
function listNames(names: string[] = []) {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} & ${names.at(-1)}` : (names[0] ?? "");
}

/**
 * A drop-off or pick-up on the driver's list: a slim line, not a stop (no card, no number, not draggable).
 * A pick-up shows when they all leave, and who waited for whom.
 */
function RideRow({ item, legs, readOnly, onLegMode }: { item: Item; legs: Props["legs"]; readOnly?: boolean; onLegMode?: Props["onLegMode"] }) {
  const pick = item.rideKind === "pick";
  return (
    <>
      {legs?.has(item.id) && <LegChips legs={legs} id={item.id} readOnly={readOnly} onLegMode={onLegMode} />}
      <div className="flex items-start gap-2.5 py-1.5 pl-1 text-[13px]">
        <Car className="mt-0.5 size-4 shrink-0 text-muted" />
        <div className="min-w-0">
          <p className="font-semibold text-muted">
            {pick ? "Pick up" : "Drop off"} {listNames(item.rideWith)}
          </p>
          <p className="text-[12px] text-muted">
            {item.name}
            {pick && item.endTime ? ` · ${fmtTime(item.endTime)}` : ""}
            {item.rideWait ? ` · waits ${item.rideWait} min` : ""}
            {item.rideLate ? <span className="text-amber-400"> · they wait {item.rideLate} min</span> : null}
          </p>
        </div>
      </div>
    </>
  );
}

interface StopRowProps extends ItemWiring {
  item: Item;
  idx: number;
  number?: string;
  /** Not this person's stop in one person's view: faded. */
  dimmed?: boolean;
  info: SectionInfo;
  /** Bookings that sit right before this stop. */
  chipsBefore?: Chips;
  /** The day's numbers (stop ids and booking pin ids), for the bookings before this stop. */
  numbers?: Map<string, string>;
  card: boolean;
  canInsert: boolean;
  insertAt: GapKey | null;
  setInsertAt: Dispatch<SetStateAction<GapKey | null>>;
  menuAt: GapKey | null;
  setMenuAt: Dispatch<SetStateAction<GapKey | null>>;
  gapAbove?: GapAbove;
}

/** One stop of a day or list: the bookings before it, the "+" gap (or the insert box), and the card. */
function StopRow({ item, idx, number, dimmed, info, chipsBefore, numbers, card, canInsert, insertAt, setInsertAt, menuAt, setMenuAt, gapAbove, ...p }: StopRowProps) {
  return (
    <div data-item-wrap className="scroll-mt-28">
      {idx > 0 && chipsBefore && (
        <div className={card ? "pt-1" : "pt-2 pb-1"}>
          <BookingRows chips={chipsBefore} card={card} date={info.date} legs={p.legs} readOnly={p.readOnly} onLegMode={p.onLegMode} onChipClick={p.onChipClick} walkOn={p.walkOn} onToggleWalk={p.onToggleWalk} numbers={numbers} color={info.color} insertBefore={gapAbove?.(idx, chipsBefore)} sectionKey={info.key} receiptsOf={p.bookingReceipts} />
        </div>
      )}
      {insertAt === idx ? (
        <div className="py-1.5 pr-1 pl-9" data-popover>
          <PlaceSearch
            autoFocus
            near={p.near}
            countryCode={p.countryCode}
            onPick={(r) => (p.onAddPlace(r, idx), setInsertAt(null))}
            onNote={(t) => (p.onAddNote(t, idx), setInsertAt(null))}
            onCancel={() => setInsertAt(null)}
          />
        </div>
      ) : (
        // A "+" before every stop, the first included (e.g. between a booking and stop 1)
        canInsert && (
          <InsertGap
            idx={idx}
            itemId={item.id}
            legs={p.legs}
            readOnly={p.readOnly}
            onLegMode={p.onLegMode}
            menuAt={menuAt}
            setMenuAt={setMenuAt}
            setInsertAt={setInsertAt}
            onAddNote={p.onAddNote}
            onAddChecklist={p.onAddChecklist}
          />
        )
      )}
      {(insertAt === idx || !canInsert) && p.legs?.has(item.id) && <LegChips legs={p.legs} id={item.id} readOnly={p.readOnly} onLegMode={p.onLegMode} />}
      <div className={dimmed ? "opacity-40" : undefined}>
        <ItemCard
          key={item.id}
          item={item}
          number={number}
          color={info.color}
          selected={p.selectedId === item.id}
          readOnly={p.readOnly}
          currency={p.currency}
          searchContext={p.searchContext}
          timeBefore={info.kind === "day" ? latestBefore(info.items, idx) : undefined}
          auto={p.autoTimes?.get(item.id)}
          onStay={p.onStay ? (m) => p.onStay!(item.id, m) : undefined}
          onSelect={() => p.onSelect(item.id)}
          onChange={(patch) => p.onChange(item.id, patch)}
          onDelete={() => p.onDelete(item.id)}
          checked={p.checked?.has(item.id)}
          selecting={!!p.checked?.size}
          onCheck={p.onCheck && info.key !== "orphan" ? (c, shift) => p.onCheck!(item.id, c, shift) : undefined}
          targets={p.targets}
          onMoveTo={p.onMoveTo ? (k) => p.onMoveTo!(item.id, k) : undefined}
          sections={p.placedIn?.get(item.id)}
          onToggleSection={p.onToggleSection ? (k) => p.onToggleSection!(item.id, k) : undefined}
          onCostDetails={p.onCostDetails ? () => p.onCostDetails!(item.id) : undefined}
          people={info.kind === "day" ? p.people : undefined}
          onReceipt={p.onReceipt ? (f) => p.onReceipt!(item.id, f) : undefined}
          receiptsLabel={p.receiptsLabel?.(item.id)}
          walkShown={p.walkOn?.has(item.id)}
          onToggleWalk={p.onToggleWalk ? () => p.onToggleWalk!(item.id) : undefined}
        />
      </div>
    </div>
  );
}

interface InsertGapProps {
  idx: number;
  itemId: string;
  legs: Props["legs"];
  readOnly?: boolean;
  onLegMode?: Props["onLegMode"];
  menuAt: GapKey | null;
  setMenuAt: Dispatch<SetStateAction<GapKey | null>>;
  setInsertAt: Dispatch<SetStateAction<GapKey | null>>;
  onAddNote: Props["onAddNote"];
  onAddChecklist?: Props["onAddChecklist"];
}

/** The "+" between two stops, its menu, and the legs (travel) that arrive at this stop. */
function InsertGap({ idx, itemId, legs, readOnly, onLegMode, menuAt, setMenuAt, setInsertAt, onAddNote, onAddChecklist }: InsertGapProps) {
  const hotel = useContext(HotelCtx);
  return (
    <div className="group/gap relative">
      <GapPlus k={idx} menuAt={menuAt} setMenuAt={setMenuAt} setInsertAt={setInsertAt} onNote={() => onAddNote("", idx)} onChecklist={onAddChecklist && (() => onAddChecklist(idx))} hotel={hotel && { name: hotel.name, add: () => hotel.add(idx) }} />
      {!legs?.has(itemId) && <div className="h-3.5" />}
      {legs?.has(itemId) && <LegChips legs={legs} id={itemId} readOnly={readOnly} onLegMode={onLegMode} />}
    </div>
  );
}

/** The hover "+" at the left of a gap, and its menu: a place (opens the search in the gap), a note, a checklist. */
function GapPlus({
  k,
  menuAt,
  setMenuAt,
  setInsertAt,
  onNote,
  onChecklist,
  hotel,
}: {
  k: GapKey;
  menuAt: GapKey | null;
  setMenuAt: Dispatch<SetStateAction<GapKey | null>>;
  setInsertAt: Dispatch<SetStateAction<GapKey | null>>;
  onNote: () => void;
  onChecklist?: () => void;
  hotel?: { name: string; add: () => void };
}) {
  const open = menuAt === k;
  return (
    <>
      <button
        onClick={() => setMenuAt((m) => (m === k ? null : k))}
        className={`tp-drag-hide absolute top-1/2 left-0 z-10 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted transition-opacity group-hover/gap:opacity-100 hover:bg-surface-2 hover:text-accent focus-visible:opacity-100 max-md:opacity-50 ${open ? "bg-surface-2 text-accent opacity-100" : "opacity-0"}`}
        title="Add something here"
        aria-label="Add something here"
      >
        <Plus className="size-4" />
      </button>
      {open && (
        <InsertMenu
          onClose={() => setMenuAt(null)}
          onPlace={() => (setMenuAt(null), setInsertAt(k))}
          onNote={() => (setMenuAt(null), onNote())}
          onChecklist={onChecklist && (() => (setMenuAt(null), onChecklist()))}
          hotel={hotel && { name: hotel.name, add: () => (setMenuAt(null), hotel.add()) }}
        />
      )}
    </>
  );
}

interface ChipGapProps {
  /** The stop index the booking's group sits before: where the new item goes. */
  index: number;
  gapKey: string;
  /** Start time for a new place (or a timed note) so it slots just above the booking. */
  startTime?: string;
  pill: boolean;
  near?: [number, number];
  countryCode?: string;
  menuAt: GapKey | null;
  setMenuAt: Dispatch<SetStateAction<GapKey | null>>;
  insertAt: GapKey | null;
  setInsertAt: Dispatch<SetStateAction<GapKey | null>>;
  onAddPlace: Props["onAddPlace"];
  onAddNote: Props["onAddNote"];
  onAddChecklist?: Props["onAddChecklist"];
}

/**
 * The "+" above a booking. A new item lands between the bookings above and the booking itself: a
 * place or note takes a time that slots it there (see timeForGap), since bookings are placed by time.
 */
function ChipGap({ index, gapKey, startTime, pill, near, countryCode, menuAt, setMenuAt, insertAt, setInsertAt, onAddPlace, onAddNote, onAddChecklist }: ChipGapProps) {
  const hotel = useContext(HotelCtx);
  if (insertAt === gapKey)
    return (
      <div className={`w-full py-1.5 pr-1 ${pill ? "" : "pl-9"}`} data-popover>
        <PlaceSearch
          autoFocus
          near={near}
          countryCode={countryCode}
          onPick={(r) => (onAddPlace(r, index, startTime), setInsertAt(null))}
          onNote={(t) => (onAddNote(t, index, startTime), setInsertAt(null))}
          onCancel={() => setInsertAt(null)}
        />
      </div>
    );
  return (
    <div className={`group/gap relative ${pill ? "w-full" : ""}`}>
      <GapPlus
        k={gapKey}
        menuAt={menuAt}
        setMenuAt={setMenuAt}
        setInsertAt={setInsertAt}
        onNote={() => onAddNote("", index, startTime)}
        onChecklist={onAddChecklist && (() => onAddChecklist(index, startTime))}
        hotel={hotel && { name: hotel.name, add: () => hotel.add(index, startTime) }}
      />
      <div className="h-3.5" />
    </div>
  );
}

/** The add row at the bottom of a day or list: place search, note and checklist. */
function AddRow({ near, countryCode, onAddPlace, onAddNote, onAddChecklist }: Pick<Props, "near" | "countryCode" | "onAddPlace" | "onAddNote" | "onAddChecklist">) {
  const hotel = useContext(HotelCtx);
  return (
    <div className="flex items-center gap-2 pt-1.5 pl-6">
      <PlaceSearch near={near} countryCode={countryCode} onPick={onAddPlace} onNote={onAddNote} />
      <button onClick={() => onAddNote("")} className={roundBtn} title="Add a note" aria-label="Add a note">
        <StickyNote className="size-[18px]" />
      </button>
      {onAddChecklist && (
        <button onClick={() => onAddChecklist()} className={roundBtn} title="Add a checklist" aria-label="Add a checklist">
          <ListChecks className="size-[18px]" />
        </button>
      )}
      {hotel && (
        <button onClick={() => hotel.add()} className={roundBtn} title={`Rest at ${hotel.name}`} aria-label={`Rest at ${hotel.name}`}>
          <BedDouble className="size-[18px]" />
        </button>
      )}
    </div>
  );
}

/** Wanderlog's "+" between stops: add a place, a note or a checklist right here. */
function InsertMenu({ onClose, onPlace, onNote, onChecklist, hotel }: { onClose: () => void; onPlace: () => void; onNote: () => void; onChecklist?: () => void; hotel?: { name: string; add: () => void } }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    setTimeout(() => document.addEventListener("mousedown", down));
    document.addEventListener("keydown", esc);
    return () => (document.removeEventListener("mousedown", down), document.removeEventListener("keydown", esc));
  }, [onClose]);
  const row = "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[15px] hover:bg-surface-2";
  return (
    <div ref={ref} data-popover className="absolute top-full left-0 z-40 mt-0.5 w-60 rounded-xl border border-line bg-surface p-1.5 shadow-2xl">
      <button onClick={onPlace} className={row}>
        <MapPin className="size-4 text-accent" /> Add a place
      </button>
      <button onClick={onNote} className={row}>
        <StickyNote className="size-4 text-muted" /> Add a note
      </button>
      {onChecklist && (
        <button onClick={onChecklist} className={row}>
          <ListChecks className="size-4 text-muted" /> Add a checklist
        </button>
      )}
      {hotel && (
        <button onClick={hotel.add} className={row}>
          <BedDouble className="size-4 shrink-0 text-muted" /> <span className="min-w-0 truncate">Rest at {hotel.name}</span>
        </button>
      )}
    </div>
  );
}

/** Optional subheading under a day or list ("Osaka", "Golden Circle"), edited in place. */
function Subheading({ value, onSave, editing, setEditing }: { value?: string; onSave?: (t: string) => void; editing: boolean; setEditing: (b: boolean) => void }) {
  if (!onSave) return value ? <p className="truncate text-[14px] font-semibold text-muted">{value}</p> : null;
  if (editing)
    return (
      <input
        autoFocus
        defaultValue={value}
        placeholder="Add a subheading, e.g. Osaka"
        onBlur={(e) => (setEditing(false), e.target.value.trim() !== (value ?? "") && onSave(e.target.value.trim()))}
        onKeyDown={(e) => (e.key === "Enter" ? (e.target as HTMLInputElement).blur() : e.key === "Escape" && setEditing(false))}
        className="mt-0.5 w-full max-w-xs rounded-md bg-surface-2 px-2 py-0.5 text-[14px] font-semibold outline-none placeholder:font-normal placeholder:text-muted/60"
      />
    );
  return value ? (
    <button onClick={() => setEditing(true)} className="group/sub flex max-w-full items-center gap-1.5 rounded-md text-left text-[14px] font-semibold text-muted hover:text-fg">
      <span className="truncate">{value}</span>
      <Pencil className="size-3.5 shrink-0 opacity-0 transition-opacity group-hover/sub:opacity-100 max-md:opacity-60" />
    </button>
  ) : null;
}

/** The day's dot doubles as its colour picker. */
function ColorDot({ color, onPick }: { color: string; onPick: (hex: string | undefined) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState<string | null>(null); // themed picker instead of the OS colour dialog
  useEffect(() => {
    if (!open) setCustom(null);
  }, [open]);
  return (
    <>
      <button
        ref={ref}
        onClick={() => setOpen((o) => !o)}
        className="grid size-[18px] shrink-0 place-items-center rounded-full hover:ring-2 hover:ring-line"
        title="Change this day's colour"
        aria-label="Change this day's colour"
      >
        <span className="size-2.5 rounded-full" style={{ background: color }} />
      </button>
      {open && ref.current && (
        <Popover anchor={ref.current} onClose={() => setOpen(false)}>
          <div className="w-56 p-3">
            <p className="mb-2 text-[12px] font-bold tracking-wider text-muted uppercase">Day colour</p>
            <div className="grid grid-cols-6 gap-2">
              {DAY_SWATCHES.map((c) => (
                <button
                  key={c}
                  onClick={() => (onPick(c), setOpen(false))}
                  className={`size-7 rounded-full ${c.toLowerCase() === color.toLowerCase() ? "ring-2 ring-fg ring-offset-2 ring-offset-surface" : "hover:scale-110"} transition-transform`}
                  style={{ background: c }}
                  aria-label={c}
                />
              ))}
            </div>
            {custom !== null && (
              <div className="tp-colorful mt-3 space-y-2.5 border-t border-line pt-3">
                <HexColorPicker color={custom} onChange={setCustom} />
                <div className="flex items-center gap-2">
                  <span className="size-7 shrink-0 rounded-full" style={{ background: custom }} />
                  <HexColorInput
                    color={custom}
                    onChange={setCustom}
                    prefixed
                    className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 py-1.5 font-mono text-[13px] uppercase outline-none focus:border-accent"
                    aria-label="Hex colour"
                  />
                  <button onClick={() => (onPick(custom), setOpen(false))} className="rounded-full bg-accent px-3 py-1.5 text-[13px] font-bold text-on-accent">
                    Use
                  </button>
                </div>
              </div>
            )}
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2.5 text-[13px] font-semibold">
              <button onClick={() => setCustom((c) => (c === null ? color : null))} className={`flex items-center gap-2 ${custom !== null ? "text-fg" : "text-muted hover:text-fg"}`}>
                <span className="size-4 rounded-full" style={{ background: "conic-gradient(#f06b8b, #e8d25a, #5fd68b, #6aa8ff, #c58cff, #f06b8b)" }} />
                Custom
              </button>
              <button onClick={() => (onPick(undefined), setOpen(false))} className="text-muted hover:text-fg">
                Reset
              </button>
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}

/**
 * Each traveller's notes on a shared booking (seat numbers…), one after another with a gap;
 * named when the booking is several people's.
 */
/** The walking-area eye for a booking that has a map position (lodging, restaurants, other); undefined when it has none. */
function walkFor(c: { r: Reservation; copies?: Reservation[] }, walkOn?: Set<string>, onToggleWalk?: (id: string) => void) {
  if (!walkable(c.r) || !walkOn || !onToggleWalk) return undefined;
  return { on: (c.copies ?? [c.r]).some((x) => walkOn.has(`res:${x.id}`)), toggle: () => onToggleWalk(`res:${c.r.id}`) };
}

/** A booking's icon buttons, as a stop's: the walking-area eye, Google Maps, and edit (opens the booking). */
function BookingActions({ r, walk, onEdit, className }: { r: Reservation; walk?: { on: boolean; toggle: () => void }; onEdit?: () => void; className: string }) {
  const btn = "grid size-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg";
  return (
    <div className={`shrink-0 items-center gap-0.5 ${className}`}>
      {walk && <WalkButton on={walk.on} onToggle={walk.toggle} />}
      <a
        href={googleMapsLink({ name: r.lat == null && r.address ? r.address : r.title, lat: r.lat, lng: r.lng })}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => e.stopPropagation()}
        className={btn}
        title="Open in Google Maps"
        aria-label="Open in Google Maps"
      >
        <ExternalLink className="size-3.5" />
      </a>
      {onEdit && (
        <button type="button" onClick={(e) => (e.stopPropagation(), onEdit())} className={btn} title="Edit booking" aria-label="Edit booking">
          <Pencil className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function BookingNotes({ copies, verb }: { copies: Reservation[]; verb?: string }) {
  // Multi-day bookings carry their notes on the first day (check-in, pick-up, departure); the
  // last day only shows the line about it (check-out time, drop-off, arrival terminal); days in
  // between show none
  const keep = END_LINES[verb ?? ""];
  const notesOf = (r: Reservation) => {
    if (verb === "Staying") return "";
    if (!keep) return r.notes ?? "";
    return (r.notes ?? "")
      .split("\n")
      .filter((l) => keep.some((k) => l.startsWith(`**${k}:**`)))
      .join("\n");
  };
  const withNotes = copies.map((r) => ({ ...r, notes: notesOf(r) })).filter((r) => r.notes.trim());
  if (!withNotes.length) return null;
  const named = copies.length > 1;
  return (
    <div className="mt-2.5 w-full space-y-2.5 border-t border-line/70 pt-2 text-[13px] leading-snug text-muted">
      {withNotes.map((r) => (
        <div key={r.id}>
          {named && r.traveler && <p className="mb-0.5 text-[11px] font-bold tracking-wide text-fg/80 uppercase">{r.traveler}</p>}
          <RichText text={r.notes!} />
        </div>
      ))}
    </div>
  );
}

const END_LINES: Record<string, string[]> = {
  "Check-out": ["Check-out"],
  "Drop off": ["Drop-off", "Fuel"],
  Arrives: ["Terminal", "Baggage"],
};

/** `t` moved by d minutes, kept within the day. */
function shiftTime(t: string, d: number) {
  const m = Math.min(1439, Math.max(0, toMin(t) + d));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/**
 * Start time for a new place in a gap: a minute after the item above when that is still before the
 * booking below (the booking then slots after it), else a minute before the booking. Undefined when
 * there is no time to order against.
 */
export function timeForGap(prev?: string, next?: string): string | undefined {
  const p = hhmm(prev);
  const n = hhmm(next);
  if (p && (!n || p < n)) return shiftTime(p, 1);
  if (n) return shiftTime(n, -1);
  return undefined;
}

/** Latest start/end time among the stops above position idx (not just the one directly above). */
function latestBefore(items: Item[], idx: number) {
  let best: string | undefined;
  for (const it of items.slice(0, idx))
    for (const t of [it.startTime, it.endTime]) {
      const v = hhmm(t);
      if (v && (!best || v > best)) best = v;
    }
  return best;
}
