import { inkOn } from "../lib/colors";
import { memoLatest } from "../lib/memo";
import { RichEditor, RichField, RichLine, RichText } from "./RichText";
import { useEffect, useState } from "react";
import { CurrencySelect } from "./CurrencySelect";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ReceiptButton } from "./ReceiptFlow";
import { Car, ReceiptText, Bookmark, CheckSquare, Clock, Users, ListChecks, Plus, X, ExternalLink, GripVertical, ImagePlus, Milestone, StickyNote, Trash2, Wallet } from "lucide-react";
import { ImagePicker } from "./ImagePicker";
import { Photo } from "./Photo";
import { PhotoCredit } from "./PhotoCredit";
import { formatMoney } from "../lib/fx";
import type { CheckItem, Item } from "../lib/trips";
import { fmtTime, StayField, TimeRangeField } from "./TimeField";
import { googleMapsLink } from "../lib/photon";
import { GoogleDetails } from "./GoogleDetails";
import { SectionPicker, type SectionTarget } from "./SectionPicker";
import { WalkButton } from "./WalkButton";

interface Props {
  item: Item;
  number?: string;
  color: string;
  selected: boolean;
  readOnly?: boolean;
  /** Trip currency, the default for a new cost. */
  currency?: string;
  /** Usually the trip destination; added to photo searches ("Strokkur Iceland"). */
  searchContext?: string;
  /** Latest time on any stop above this one that day (where an empty time picker opens). */
  timeBefore?: string;
  /** Auto stop times: item.startTime/endTime are the worked-out times; you set how long instead. */
  auto?: { stay: number; isDefault: boolean; nextDay: boolean };
  onStay?: (min: number | undefined) => void;
  onSelect: () => void;
  onChange: (patch: Partial<Item>) => void;
  onDelete: () => void;
  /** Multi-select */
  checked?: boolean;
  selecting?: boolean;
  onCheck?: (checked: boolean, shift: boolean) => void;
  /** Days and lists, for the "Added to ▾" menu */
  targets?: SectionTarget[];
  onMoveTo?: (section: string) => void;
  /** Days/lists this place is on (copies of it), and add/remove it on one. */
  sections?: string[];
  onToggleSection?: (section: string) => void;
  /** Open the budget editor (category, who paid, split) for this stop's cost. */
  onCostDetails?: () => void;
  /** Snap a receipt for this stop (opens the camera). */
  onReceipt?: (f: File) => void;
  /** Receipts spent here, e.g. "¥2,340 · 2 receipts". */
  receiptsLabel?: string;
  /** The trip's people (days only): pick who goes to this stop. */
  people?: string[];
  /** Walking area around this stop: on now, and the eye toggle. */
  walkShown?: boolean;
  onToggleWalk?: () => void;
}

/** Wanderlog-style teardrop marker with the stop number, in the day's colour. */
export function PinMarker({ color, label, size = 28 }: { color: string; label?: string | number; size?: number }) {
  return (
    <svg width={size} height={size * 1.2} viewBox="0 0 28 34" className="shrink-0 drop-shadow-sm" aria-hidden>
      <path d="M14 33c-1-3.2-3.4-6-6.2-8.8A12.5 12.5 0 1 1 26.5 14c0 3.7-1.6 7-4.3 10.2C19.4 27 17 29.8 14 33z" fill={color} stroke="rgb(0 0 0 / .35)" strokeWidth="1" />
      <text x="14" y="18.3" textAnchor="middle" fontSize={String(label ?? "").length > 1 ? 10.5 : 12.5} fontWeight="700" fill={inkOn(color)} fontFamily="Source Sans 3 Variable, system-ui">
        {label ?? "•"}
      </text>
    </svg>
  );
}

/** Auto times: the worked-out arrival–leave time (read-only) and the "how long" pill you edit. */
function AutoTimeChips({ item, auto, onStay, readOnly, chip }: { item: Item; auto: NonNullable<Props["auto"]>; onStay?: (m: number | undefined) => void; readOnly?: boolean; chip: string }) {
  return (
    <>
      <span className={chip} title="Worked out from the day's start, how long each stop takes and the travel between">
        <Clock className="size-3.5 text-accent" /> {fmtTime(item.startTime)} – {fmtTime(item.endTime)}
        {auto.nextDay && <span className="text-[11px] text-muted">+1</span>}
      </span>
      <StayField value={auto.stay} isDefault={auto.isDefault} disabled={readOnly || !onStay} onChange={(m) => onStay?.(m)} className={`${chip} ${readOnly ? "" : "hover:bg-accent/20"}`} />
    </>
  );
}

/**
 * A stop / note / checklist card. The sortable hook re-renders on every drag-state change, so it
 * lives in this thin wrapper and hands the card only what it draws with; the card itself only
 * re-renders when its own data changed (see memoLatest).
 */
export function ItemCard(props: Props) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.item.id, disabled: props.readOnly });
  return <ItemCardMemo {...props} sortable={{ attributes, listeners, setNodeRef, transform, transition, isDragging }} />;
}

type SortableBits = Pick<ReturnType<typeof useSortable>, "attributes" | "listeners" | "setNodeRef" | "transform" | "transition" | "isDragging">;

/** The card as it looks while being dragged (rendered in the DragOverlay; no sortable hooks). */
export function ItemCardDragPreview(props: Pick<Props, "item" | "number" | "color" | "currency">) {
  return (
    <div className="rotate-[0.6deg] cursor-grabbing rounded-xl shadow-2xl ring-1 ring-accent/60">
      <ItemCardView {...props} selected={false} readOnly onSelect={() => undefined} onChange={() => undefined} onDelete={() => undefined} overlay />
    </div>
  );
}

const ItemCardMemo = memoLatest(ItemCardView, "ItemCard");

function ItemCardView({
  item, number, color, selected, readOnly, currency = "CAD", searchContext, timeBefore, auto, onStay, onSelect, onChange, onDelete,
  checked, selecting, onCheck, targets, onMoveTo, sections, onToggleSection, onCostDetails, people, onReceipt, receiptsLabel, sortable, overlay, walkShown, onToggleWalk,
}: Props & { sortable?: SortableBits; overlay?: boolean }) {
  const { setNodeRef, transform, transition, isDragging } = sortable ?? ({} as Partial<SortableBits>);
  const style = sortable ? { transform: CSS.Translate.toString(transform ?? null), transition } : undefined;
  const [picking, setPicking] = useState(false);
  const isPlace = item.kind === "place";
  const subtitle = [item.category && capitalize(item.category), item.address?.split(",").slice(0, 2).join(",")].filter(Boolean).join(" · ");

  return (
    <div
      ref={setNodeRef}
      style={style}
      id={overlay ? undefined : `item-${item.id}`}
      className={`group relative flex items-start gap-2 py-1 ${overlay ? "bg-bg pr-1 pl-1" : ""} ${isDragging ? "z-10 opacity-30" : ""}`}
    >
      <CardGutter item={item} color={color} number={number} readOnly={readOnly} sortable={sortable} onCheck={onCheck} selecting={selecting} checked={checked} />

      {item.waypoint ? (
        <WaypointRow item={item} selected={selected} readOnly={readOnly} onSelect={onSelect} onChange={onChange} onDelete={onDelete} targets={targets} onMoveTo={onMoveTo} onToggleSection={onToggleSection} sections={sections} onCheck={onCheck} checked={checked} currency={currency} />
      ) : (
      <div
        onClick={isPlace ? onSelect : undefined}
        className={`flex min-w-0 flex-1 gap-3 rounded-xl border p-3 transition-colors ${isPlace ? "@container cursor-pointer" : ""} ${
          selected && isPlace
            ? "border-accent/60 bg-surface-2"
            : isPlace
              ? "border-line/70 bg-surface hover:border-line hover:bg-surface-2/60"
              : item.kind === "checklist"
                ? "border-line/70 bg-surface"
                : "border-transparent bg-surface-2/40 hover:bg-surface-2/70"
        }`}
      >
        <div className="min-w-0 flex-1">
          {/* Narrow cards (see @container on the box): the photo floats top right, so the title wraps beside it */}
          {isPlace && item.image && !selected && (
            <div className="float-right mb-1 ml-2 hidden size-14 overflow-hidden rounded-lg @max-sm:block">
              <Photo srcs={[item.image.thumb, item.image.url]} className="size-full object-cover" />
            </div>
          )}
          <div className="flex items-start justify-between gap-2">
            <CardTitle item={item} readOnly={readOnly} onChange={onChange} onDelete={onDelete} />
            <CardActions item={item} readOnly={readOnly} onReceipt={onReceipt} onChange={onChange} onDelete={onDelete} walkShown={walkShown} onToggleWalk={onToggleWalk} className={`${TITLE_ACTIONS} @max-sm:hidden`} />
          </div>
          {isPlace && subtitle && <p className="mt-0.5 truncate text-sm text-muted @max-sm:line-clamp-2 @max-sm:whitespace-normal">{subtitle}</p>}
          {isPlace && !selected && item.notes && <RichText text={item.notes} className="mt-1.5 line-clamp-3 text-[15px] leading-snug text-fg" />}

          {isPlace && !selected && (auto || item.startTime || item.endTime || item.cost != null || !!item.who?.length || !!receiptsLabel) && (
            <ClosedChips item={item} auto={auto} onStay={onStay} readOnly={readOnly} timeBefore={timeBefore} receiptsLabel={receiptsLabel} currency={currency} onChange={onChange} onCostDetails={onCostDetails} />
          )}

          {selected && isPlace && (
            <OpenDetails
              item={item} auto={auto} onStay={onStay} readOnly={readOnly} timeBefore={timeBefore} targets={targets} onMoveTo={onMoveTo} onToggleSection={onToggleSection}
              sections={sections} onCheck={onCheck} checked={checked} people={people} onChange={onChange} currency={currency} onCostDetails={onCostDetails}
            />
          )}

          {/* Narrow cards: the actions move down here, always visible */}
          {isPlace && <CardActions item={item} readOnly={readOnly} onReceipt={onReceipt} onChange={onChange} onDelete={onDelete} walkShown={walkShown} onToggleWalk={onToggleWalk} className="mt-2 hidden justify-end @max-sm:flex" />}
        </div>

        {isPlace && (item.image || (selected && !readOnly)) && <PhotoSlot item={item} selected={selected} readOnly={readOnly} onOpenPicker={() => setPicking(true)} className={selected ? "" : "@max-sm:hidden"} />}
      </div>
      )}

      {picking && (
        <ImagePicker
          initialQuery={[item.name, searchContext].filter(Boolean).join(" ")}
          name={item.name}
          coords={item.lat != null && item.lng != null ? [item.lng, item.lat] : undefined}
          googlePlaceId={item.googlePlaceId}
          address={item.address}
          current={item.image}
          onPick={(image) => onChange({ image })}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

/** A navigation point: a slim row with its name and one muted line. No photo, times, cost or Google details. */
function WaypointRow(p: Pick<Props, "item" | "readOnly" | "onChange" | "onDelete" | "targets" | "onMoveTo" | "onToggleSection" | "sections" | "onCheck" | "checked"> & { selected: boolean; onSelect: () => void; currency: string }) {
  const { item, selected, readOnly, onSelect, onChange, onDelete } = p;
  return (
    <div
      onClick={onSelect}
      className={`flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-xl border px-3 py-2 transition-colors ${selected ? "border-accent/60 bg-surface-2" : "border-line/70 bg-surface hover:border-line hover:bg-surface-2/60"}`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <CardTitle item={item} readOnly={readOnly} onChange={onChange} onDelete={onDelete} />
          <CardActions item={item} readOnly={readOnly} onChange={onChange} onDelete={onDelete} />
        </div>
        <p className="mt-0.5 truncate text-sm text-muted">Navigation point{item.address ? ` · ${item.address}` : ""}</p>
        {selected && <OpenDetails {...p} />}
      </div>
    </div>
  );
}

/** The left gutter: the drag handle (not in read-only), then the pin, which becomes a checkbox while selecting. */
function CardGutter({
  item,
  color,
  number,
  readOnly,
  sortable,
  onCheck,
  selecting,
  checked,
}: Pick<Props, "item" | "color" | "number" | "readOnly" | "onCheck" | "selecting" | "checked"> & { sortable?: SortableBits }) {
  return (
    <>
      {!readOnly && sortable && (
        <button
          {...sortable.attributes}
          {...sortable.listeners}
          onClick={(e) => e.stopPropagation()}
          className="absolute top-1/2 -left-5 grid h-12 w-7 -translate-y-1/2 cursor-grab touch-none place-items-center rounded-lg text-muted/60 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-surface-2 hover:text-fg active:cursor-grabbing max-md:opacity-100"
          aria-label="Drag to reorder"
        >
          <GripVertical className="size-5" />
        </button>
      )}

      <div className="relative mt-2.5 w-7 shrink-0">
        {/* Hovering swaps the pin for a checkbox (multi-select); while selecting, every row shows one */}
        <div className={onCheck && (selecting || checked) ? "invisible" : onCheck ? "md:group-hover:invisible" : ""}>
          {item.waypoint ? (
            <span className="mx-auto mt-1.5 block size-3 rounded-full ring-2 ring-bg" style={{ background: color }} />
          ) : item.kind === "place" ? (
            <PinMarker color={color} label={number} />
          ) : item.kind === "checklist" ? (
            <ListChecks className="mx-auto mt-0.5 size-5 text-muted" />
          ) : (
            <StickyNote className="mx-auto mt-0.5 size-5 text-muted" />
          )}
        </div>
        {onCheck && (
          <label
            onClick={(e) => e.stopPropagation()}
            className={`absolute inset-x-0 top-0.5 flex cursor-pointer justify-center ${selecting || checked ? "" : "invisible md:group-hover:visible"}`}
            title="Select"
          >
            <input
              type="checkbox"
              checked={!!checked}
              onChange={() => undefined}
              onClick={(e) => onCheck(!checked, (e as React.MouseEvent).shiftKey)}
              className="size-[18px] cursor-pointer rounded accent-[var(--accent)]"
              aria-label={`Select ${item.name}`}
            />
          </label>
        )}
      </div>
    </>
  );
}

/** The card's heading: a stop's name, or a checklist / note in its editable form. */
function CardTitle({ item, readOnly, onChange, onDelete }: Pick<Props, "item" | "readOnly" | "onChange" | "onDelete">) {
  return item.kind === "place" ? (
    <p className="text-[17px] leading-snug font-bold">{item.name}</p>
  ) : item.kind === "checklist" ? (
    <ChecklistBody item={item} readOnly={readOnly} onChange={onChange} onDelete={onDelete} />
  ) : (
    <NoteBody text={item.name} readOnly={readOnly} onCommit={(name) => (name.trim() ? name !== item.name && onChange({ name }) : onDelete())} />
  );
}

/** Where the actions sit in a title row: hover-revealed on desktop, always on touch screens. */
export const TITLE_ACTIONS = "flex -mt-1 -mr-1 opacity-0 transition-opacity group-hover:opacity-100 max-md:opacity-100";

/** The icon buttons at the card's top right: scan a receipt from the stop, open it in Google Maps, make it a navigation point, remove it. */
function CardActions({ item, readOnly, onReceipt, onChange, onDelete, walkShown, onToggleWalk, className = TITLE_ACTIONS }: Pick<Props, "item" | "readOnly" | "onReceipt" | "onChange" | "onDelete" | "walkShown" | "onToggleWalk"> & { className?: string }) {
  const isPlace = item.kind === "place";
  return (
    <div className={`shrink-0 items-center gap-0.5 ${className}`}>
      {isPlace && onToggleWalk && !item.waypoint && item.lat != null && <WalkButton on={!!walkShown} onToggle={onToggleWalk} />}
      {isPlace && onReceipt && !readOnly && !item.waypoint && (
        <ReceiptButton onFile={onReceipt} title="Scan a receipt from here" className="grid size-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg" />
      )}
      {isPlace && (
        <a
          href={googleMapsLink(item)}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="grid size-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
          title="Open in Google Maps"
        >
          <ExternalLink className="size-3.5" />
        </a>
      )}
      {isPlace && !readOnly && (
        <button
          onClick={(e) => (e.stopPropagation(), onChange({ waypoint: item.waypoint ? undefined : true }))}
          className="grid size-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
          title={item.waypoint ? "Make it a stop again" : "Just route through here (no time, no number)"}
          aria-label={item.waypoint ? "Make it a stop again" : "Just route through here (no time, no number)"}
        >
          <Milestone className="size-3.5" />
        </button>
      )}
      {!readOnly && (
        <button onClick={(e) => (e.stopPropagation(), onDelete())} className="grid size-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-danger" title="Remove">
          <Trash2 className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/** The chip row on a closed stop card: receipts, who goes, the times (worked out or set), and the cost. */
function ClosedChips({
  item,
  auto,
  onStay,
  readOnly,
  timeBefore,
  receiptsLabel,
  currency,
  onChange,
  onCostDetails,
}: Pick<Props, "item" | "auto" | "onStay" | "readOnly" | "timeBefore" | "receiptsLabel" | "onChange" | "onCostDetails"> & { currency: string }) {
  return (
    <div className="mt-2.5 flex flex-wrap gap-1.5 text-[13px] font-semibold">
      {receiptsLabel && (
        <span className={chip} title="Receipts linked to this stop (Budget → Receipts)">
          <ReceiptText className="size-3.5 text-accent" /> {receiptsLabel}
        </span>
      )}
      {!!item.who?.length && (
        <span className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-surface-2 px-2.5 py-1 text-muted" title="Only they go here; their route is drawn on its own">
          <Users className="size-3.5" /> {item.who.join(" & ")}
          {item.ride ? ` · with ${item.ride.by}` : null}
        </span>
      )}
      {/* Who goes always gets its own line: times and costs start on the next */}
      {!!item.who?.length && <span className="basis-full" aria-hidden />}
      {auto && <AutoTimeChips item={item} auto={auto} onStay={onStay} readOnly={readOnly} chip={chip} />}
      {!auto && (item.startTime || item.endTime) && (
        <TimeRangeField
          after={timeBefore}
          disabled={readOnly}
          start={item.startTime}
          end={item.endTime}
          onChange={(startTime, endTime) => onChange({ startTime, endTime })}
          title="Change time"
          className={`${chip} ${readOnly ? "" : "hover:bg-accent/20"}`}
        >
          <Clock className="size-3.5 text-accent" />{" "}
          {item.startTime ? `${fmtTime(item.startTime)}${item.endTime ? ` – ${fmtTime(item.endTime)}` : ""}` : `Until ${fmtTime(item.endTime!)}`}
        </TimeRangeField>
      )}
      {item.cost != null && (
        <button
          type="button"
          disabled={readOnly || !onCostDetails}
          onClick={(e) => (e.stopPropagation(), onCostDetails?.())}
          title="Cost details"
          className={`${chip} ${readOnly ? "" : "hover:bg-accent/20"}`}
        >
          <Wallet className="size-3.5 text-accent" /> {formatMoney(item.cost, item.costCurrency ?? currency)}
        </button>
      )}
    </div>
  );
}

/** The open stop card: where it sits in the plan, who goes, times, cost, Google details and notes. */
function OpenDetails({
  item,
  auto,
  onStay,
  readOnly,
  timeBefore,
  targets,
  onMoveTo,
  onToggleSection,
  sections,
  onCheck,
  checked,
  people,
  onChange,
  currency,
  onCostDetails,
}: Pick<Props, "item" | "auto" | "onStay" | "readOnly" | "timeBefore" | "targets" | "onMoveTo" | "onToggleSection" | "sections" | "onCheck" | "checked" | "people" | "onChange" | "onCostDetails"> & { currency: string }) {
  // A navigation point has no time, cost, people or Google details: only where it sits and notes
  const point = !!item.waypoint;
  return (
    <div className="mt-3 space-y-2" onClick={(e) => e.stopPropagation()}>
      {!readOnly && (targets?.length || onCheck) && (
        <SectionRow item={item} targets={targets} onMoveTo={onMoveTo} onToggleSection={onToggleSection} sections={sections} onCheck={onCheck} checked={checked} />
      )}
      {!point && people && people.length > 1 && !readOnly && <WhoPicker item={item} people={people} onChange={onChange} />}
      {!point && people && people.length > 1 && !readOnly && !!item.who?.length && <RidePicker item={item} people={people} onChange={onChange} />}
      {!point && <TimeRow item={item} auto={auto} onStay={onStay} readOnly={readOnly} timeBefore={timeBefore} onChange={onChange} />}
      {!point && (item.cost != null || !readOnly) && <CostRow item={item} readOnly={readOnly} currency={currency} onChange={onChange} onCostDetails={onCostDetails} />}
      {!point && <GoogleDetails item={item} onLink={(googlePlaceId) => onChange({ googlePlaceId })} onSnapshot={(d) => onChange({ google: { ...d, fetchedAt: Date.now() } })} />}
      {(item.notes || !readOnly) && <NotesInput disabled={readOnly} value={item.notes ?? ""} onCommit={(v) => onChange({ notes: v })} />}
    </div>
  );
}

/** The "Added to ▾" row: the day or list this stop sits on, and the select button on touch screens. */
function SectionRow({ item, targets, onMoveTo, onToggleSection, sections, onCheck, checked }: Pick<Props, "item" | "targets" | "onMoveTo" | "onToggleSection" | "sections" | "onCheck" | "checked">) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      {targets && onMoveTo && (
        <SectionPicker
          targets={targets}
          current={item.section}
          onPick={(k) => (onToggleSection ? onToggleSection(k) : k !== item.section && onMoveTo(k))}
          selected={onToggleSection ? sections : undefined}
          className={`${PILL} hover:border-accent hover:text-fg`}
        >
          <Bookmark className="size-3.5" />
          {targets.find((t) => t.key === item.section)?.label ?? "Move to"}
          {sections && sections.length > 1 && <span className="text-accent">+{sections.length - 1}</span>}
        </SectionPicker>
      )}
      {onCheck && !checked && (
        <button onClick={() => onCheck(true, false)} className="flex items-center gap-1.5 rounded-full px-2 py-1 font-semibold text-muted hover:text-fg md:hidden">
          <CheckSquare className="size-3.5" /> Select
        </button>
      )}
    </div>
  );
}

/** Who goes here: everyone, or only the people ticked (they get their own route). */
function WhoPicker({ item, people, onChange }: { item: Item; people: string[]; onChange: (patch: Partial<Item>) => void }) {
  // A ride only makes sense while its driver is not one of the goers and someone is left to drive
  const setWho = (who?: string[]) => onChange({ who, ...(item.ride && (!who || who.includes(item.ride.by)) ? { ride: undefined } : {}) });
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
      <Users className="size-3.5 text-muted" />
      {[undefined, ...people].map((t) => {
        const on = t === undefined ? !item.who?.length : !!item.who?.includes(t);
        return (
          <button
            key={t ?? "everyone"}
            type="button"
            onClick={() => {
              if (t === undefined) return setWho(undefined);
              const next = on ? (item.who ?? []).filter((x) => x !== t) : [...(item.who ?? []), t];
              // Everyone ticked = everyone
              setWho(next.length && next.length < people.length ? next : undefined);
            }}
            title={t ? `Only ${t} goes here (their own route)` : "Everyone goes here"}
            className={`rounded-full px-2.5 py-1 font-semibold ${on ? "bg-accent text-on-accent" : "bg-surface-2 text-muted hover:text-fg"}`}
          >
            {t ?? "Everyone"}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Getting there, for a place only some go to: on their own way, or driven by one person who isn't
 * going here. The driver can drop them off here and/or pick them up after (the stops that follow).
 */
function RidePicker({ item, people, onChange }: { item: Item; people: string[]; onChange: (patch: Partial<Item>) => void }) {
  const ride = item.ride;
  const toggle = (k: "drop" | "pick") => {
    const next = { ...ride!, [k]: !ride![k] };
    onChange({ ride: next.drop || next.pick ? next : undefined });
  };
  const drivers = people.filter((t) => !item.who?.includes(t));
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
      <Car className="size-3.5 text-muted" />
      <span className="font-semibold text-muted">Getting there</span>
      {[undefined, ...drivers].map((t) => {
        const on = t === undefined ? !ride : ride?.by === t;
        return (
          <button
            key={t ?? "own"}
            type="button"
            onClick={() => onChange({ ride: t === undefined ? undefined : { by: t, drop: true, pick: true } })}
            title={t ? `${t} drives them here` : "They get there on their own"}
            className={`rounded-full px-2.5 py-1 font-semibold ${on ? "bg-accent text-on-accent" : "bg-surface-2 text-muted hover:text-fg"}`}
          >
            {t ?? "Own way"}
          </button>
        );
      })}
      {ride &&
        (["drop", "pick"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={!!ride[k]}
            onClick={() => toggle(k)}
            className={`rounded-full border px-2.5 py-1 font-semibold ${ride[k] ? "border-accent text-accent" : "border-line text-muted hover:text-fg"}`}
          >
            {k === "drop" ? "Drop off" : "Pick up"}
          </button>
        ))}
    </div>
  );
}

/** The time row: the worked-out arrival to leave with its "how long" pill (auto), or a time range you set. */
function TimeRow({ item, auto, onStay, readOnly, timeBefore, onChange }: Pick<Props, "item" | "auto" | "onStay" | "readOnly" | "timeBefore" | "onChange">) {
  return (
    <>
      {auto && (
        <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
          <AutoTimeChips item={item} auto={auto} onStay={onStay} readOnly={readOnly} chip={`${PILL}`} />
        </div>
      )}
      {!auto && (
        <div className="flex items-center">
          <TimeRangeField
            after={timeBefore}
            disabled={readOnly}
            start={item.startTime}
            end={item.endTime}
            onChange={(startTime, endTime) => onChange({ startTime, endTime })}
            className={`${PILL} ${readOnly ? "" : "hover:border-accent hover:text-fg"}`}
          />
        </div>
      )}
    </>
  );
}

/** The cost box, and once there's a cost, the button for its category and split. */
function CostRow({ item, readOnly, currency, onChange, onCostDetails }: Pick<Props, "item" | "readOnly" | "onChange" | "onCostDetails"> & { currency: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <CostInput
        disabled={readOnly}
        amount={item.cost}
        currency={item.costCurrency ?? currency}
        onCommit={(cost, costCurrency) => onChange({ cost, costCurrency: cost == null || costCurrency === currency ? undefined : costCurrency })}
      />
      {item.cost != null && onCostDetails && !readOnly && (
        <button onClick={onCostDetails} className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold text-muted hover:bg-surface hover:text-fg">
          <Users className="size-3.5" /> Category & split
        </button>
      )}
    </div>
  );
}

/** The photo at the card's right edge: the stop's photo, or a placeholder that opens the picker. */
function PhotoSlot({ item, selected, readOnly, onOpenPicker, className = "" }: Pick<Props, "item" | "selected" | "readOnly"> & { onOpenPicker: () => void; className?: string }) {
  return (
    <div className={`flex w-[72px] shrink-0 flex-col items-stretch gap-1 sm:w-20 ${className}`}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          if (!readOnly) onOpenPicker();
          else if (item.image?.link) window.open(item.image.link, "_blank", "noopener");
        }}
        className={`relative size-[72px] shrink-0 overflow-hidden rounded-lg sm:size-20 ${item.image ? "bg-surface-2" : "border border-dashed border-line text-muted hover:border-accent hover:text-fg"}`}
        title={item.image ? item.image.credit ?? "Photo" : "Add a photo"}
      >
        {item.image ? (
          <Photo srcs={[item.image.thumb, item.image.url]} className="size-full object-cover" />
        ) : (
          <span className="flex size-full flex-col items-center justify-center gap-1 text-[10px]">
            <ImagePlus className="size-4" /> Photo
          </span>
        )}
      </button>
      {/* The photo's credit sits under the photo when the card is open, using no extra row */}
      {selected && item.image && <PhotoCredit img={item.image} className="line-clamp-3 block text-center text-[10px] leading-tight [overflow-wrap:anywhere] text-muted" />}
    </div>
  );
}

/** Every control row in the open card is the same pill, so their icons line up on the left. */
const PILL = "flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-[13px] font-semibold text-muted";

function CostInput({ amount, currency, disabled, onCommit }: { amount?: number; currency: string; disabled?: boolean; onCommit: (a: number | undefined, c: string) => void }) {
  return (
    <div className={`${PILL} py-1 pr-1 focus-within:border-accent`}>
      <Wallet className="size-3.5 shrink-0" />
      <input
        type="number"
        min="0"
        step="any"
        disabled={disabled}
        key={amount}
        defaultValue={amount ?? ""}
        placeholder="Cost"
        onBlur={(e) => {
          const v = e.target.value === "" ? undefined : Number(e.target.value);
          if (v !== amount) onCommit(v, currency);
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className="w-20 bg-transparent py-0.5 text-fg outline-none [appearance:textfield] placeholder:font-normal placeholder:text-muted/60 [&::-webkit-inner-spin-button]:appearance-none"
      />
      <CurrencySelect value={currency} disabled={disabled} onChange={(c) => amount != null && onCommit(amount, c)} className="!rounded-full !px-2 !py-0.5 text-[13px] text-fg" />
    </div>
  );
}


/** Stop notes: formatted text; click to edit in place (bold, lists… from the selection bar). */
function NotesInput({ value, onCommit, disabled }: { value: string; onCommit: (v: string) => void; disabled?: boolean }) {
  return (
    <RichField
      value={value}
      readOnly={disabled}
      onCommit={onCommit}
      placeholder="Add notes, links, reservation numbers…"
      className="w-full rounded-lg bg-surface px-2.5 py-1.5 text-sm leading-relaxed text-fg"
      editClassName="focus:ring-1 focus:ring-accent/50"
    />
  );
}

export const chip = "flex items-center gap-1.5 whitespace-nowrap rounded-full bg-accent/12 px-2.5 py-1 text-fg ring-1 ring-accent/25 transition-colors disabled:cursor-default";

export const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

const newId = () => Math.random().toString(36).slice(2, 10);

/** A note: edits in place; empty notes remove themselves. */
function NoteBody({ text, readOnly, onCommit }: { text: string; readOnly?: boolean; onCommit: (t: string) => void }) {
  return (
    <RichField
      value={text}
      readOnly={readOnly}
      autoFocus={!text}
      onCommit={() => undefined}
      onDone={onCommit}
      placeholder="Write a note…"
      className="min-w-0 flex-1 text-[15px] leading-relaxed"
    />
  );
}

/** A checklist: optional title, tick boxes, Enter adds a row, Backspace on an empty row removes it. */
function ChecklistBody({ item, readOnly, onChange, onDelete }: { item: Item; readOnly?: boolean; onChange: (p: Partial<Item>) => void; onDelete: () => void }) {
  const checks = item.checks ?? [];
  const [focusId, setFocusId] = useState<string | null>(checks.length === 1 && !checks[0].text ? checks[0].id : null);
  const save = (next: CheckItem[]) => onChange({ checks: next });
  const done = checks.filter((c) => c.done).length;
  return (
    <div className="min-w-0 flex-1" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2">
        <input
          disabled={readOnly}
          defaultValue={item.name}
          key={item.name}
          placeholder="Checklist"
          onBlur={(e) => e.target.value !== item.name && onChange({ name: e.target.value })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          className="min-w-0 flex-1 bg-transparent text-[16px] font-bold outline-none placeholder:text-muted/70"
        />
        {checks.length > 0 && <span className="text-[12px] text-muted tabular-nums">{done}/{checks.length}</span>}
      </div>
      <ul className="mt-1.5 space-y-0.5">
        {checks.map((c, i) => (
          <li key={c.id} className="group/row flex items-center gap-2.5">
            <input
              type="checkbox"
              disabled={readOnly}
              checked={!!c.done}
              onChange={() => save(checks.map((x) => (x.id === c.id ? { ...x, done: !x.done } : x)))}
              className="size-[17px] shrink-0 cursor-pointer accent-[var(--accent)]"
              aria-label={c.text || "Item"}
            />
            <CheckText
              text={c.text}
              done={!!c.done}
              readOnly={readOnly}
              focus={focusId === c.id}
              onFocused={() => setFocusId(null)}
              onCommit={(t) => save(checks.map((x) => (x.id === c.id ? { ...x, text: t } : x)))}
              onEnter={(t) => {
                const id = newId();
                const next = checks.map((x) => (x.id === c.id ? { ...x, text: t } : x));
                next.splice(i + 1, 0, { id, text: "" });
                setFocusId(id);
                save(next);
              }}
              onBackspaceEmpty={
                checks.length > 1
                  ? () => {
                      setFocusId(checks[i - 1]?.id ?? checks[i + 1]?.id ?? null);
                      save(checks.filter((x) => x.id !== c.id));
                    }
                  : undefined
              }
            />
            {!readOnly && (
              <button onClick={() => save(checks.filter((x) => x.id !== c.id))} className="text-muted opacity-0 group-hover/row:opacity-100 hover:text-danger" aria-label="Remove item">
                <X className="size-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <button
          onClick={() => {
            const id = newId();
            setFocusId(id);
            save([...checks, { id, text: "" }]);
          }}
          className="mt-1 flex items-center gap-1.5 py-0.5 text-[13px] font-semibold text-muted hover:text-fg"
        >
          <Plus className="size-3.5" /> Add item
        </button>
      )}
      {!readOnly && !item.name && checks.every((c) => !c.text) && checks.length > 0 && focusId === null && (
        <button onClick={onDelete} className="ml-3 text-[12px] text-muted hover:text-danger">
          Discard empty checklist
        </button>
      )}
    </div>
  );
}

/** A checklist row's text: formatted (ticked rows struck through); click to edit, caret where you clicked. */
function CheckText(p: { text: string; done: boolean; readOnly?: boolean; focus: boolean; onFocused: () => void; onCommit: (t: string) => void; onEnter: (t: string) => void; onBackspaceEmpty?: () => void }) {
  const [editing, setEditing] = useState<{ x: number; y: number } | null | false>(false);
  // A row just added with Enter: take over its focus so it stays in edit mode until you leave it
  useEffect(() => {
    if (p.focus) (setEditing(null), p.onFocused());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.focus]);
  const tone = `min-w-0 flex-1 py-0.5 text-[15px] ${p.done ? "text-muted line-through" : ""}`;
  const edit = p.focus || editing !== false || (!p.text && !p.readOnly);
  if (!edit)
    return (
      <span
        onClick={(e) => !p.readOnly && !(e.target as HTMLElement).closest("a") && setEditing({ x: e.clientX, y: e.clientY })}
        className={`${tone} ${p.readOnly ? "" : "cursor-text"}`}
      >
        <RichLine text={p.text} />
      </span>
    );
  return (
    <RichEditor
      singleLine
      value={p.text}
      autoFocus={p.focus || editing !== false}
      caretAt={editing || null}
      placeholder="List item"
      onCommit={p.onCommit}
      onEnter={p.onEnter}
      onBackspaceEmpty={p.onBackspaceEmpty}
      onBlur={() => setEditing(false)}
      className={tone}
    />
  );
}
