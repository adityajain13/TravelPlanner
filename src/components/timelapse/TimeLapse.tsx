import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChangesViews } from "../HistoryDialog";
import { createPortal } from "react-dom";
import type * as Y from "yjs";
import { Pause, Play, RotateCcw, X } from "lucide-react";
import { diffSnapshots, liveSnapshot, readSnapshots, type BookingChange, type MovedStop, type RenamedStop, type RetimedStop, type SnapBooking, type SnapItem, type SnapshotDiff } from "../../lib/snapshots";
import { readTrip, snapshotTrip } from "../../lib/trips";
import { historyArray } from "../../lib/history";
import { dtf } from "../../lib/intl";
import { askConfirm } from "../ConfirmDialog";
import { makeLabels, playSteps, storyLines, type Labels } from "./story";

/* Full-screen "how the trip changed": the plan saved before the trip against how it ended up. */

const STEP_MS = 600;

function useDocTick(doc: Y.Doc) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const bump = () => setN((x) => x + 1);
    doc.on("update", bump);
    return () => {
      doc.off("update", bump);
    };
  }, [doc]);
  return n;
}

const shortDate = (ms: number) => dtf(undefined, { month: "short", day: "numeric" }).format(new Date(ms));
const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function TimeLapse({ doc, today, readOnly, onClose, onLog }: { doc: Y.Doc; today: string; readOnly: boolean; onClose: () => void; /** Switch to the change log. */ onLog?: () => void }) {
  const tick = useDocTick(doc);
  const snaps = useMemo(() => readSnapshots(doc), [doc, tick]);
  const trip = useMemo(() => readTrip(doc), [doc, tick]);
  const oldestAt = useMemo(() => historyArray(doc).get(0)?.at, [doc, tick]);
  const live = useMemo(() => (snaps.after ? null : liveSnapshot(doc, "after", false)), [doc, snaps.after, tick]);
  const before = snaps.before;
  const after = snaps.after ?? live;
  const diff: SnapshotDiff | null = useMemo(() => (before && after ? diffSnapshots(before, after) : null), [before, after]);
  const listTitles = useMemo(() => new Map(trip.lists.map((l) => [`list:${l.id}`, l.title])), [trip.lists]);
  const L: Labels = useMemo(() => makeLabels(after?.startDate ?? before?.startDate, listTitles), [after?.startDate, before?.startDate, listTitles]);
  const steps = useMemo(() => (diff ? playSteps(diff, L) : []), [diff, L]);

  const [index, setIndex] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const last = steps.length - 1;
  const cur = index >= 0 && index <= last ? index : -1;
  const active = cur >= 0 ? steps[cur].target : undefined;

  // Escape closes the screen (the confirm dialog, when up, takes its own Escape first)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // One step at a time: the first after a moment, then every STEP_MS
  useEffect(() => {
    if (!playing) return;
    if (cur >= last) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setIndex(cur + 1), cur < 0 ? 0 : STEP_MS);
    return () => clearTimeout(t);
  }, [playing, cur, last]);

  // Bring the changed row into view
  useEffect(() => {
    if (!active || !root.current) return;
    const el = root.current.querySelector<HTMLElement>(`[data-step="${active}"]`);
    el?.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [active]);

  const retakeBefore = async () => {
    if (await askConfirm({ title: "Retake the before plan?", body: "It replaces the saved \"before\" plan with the trip as it is right now.", confirmLabel: "Retake", danger: false }))
      snapshotTrip(doc, "before", true);
  };

  const onPlayToggle = () => {
    if (playing) return setPlaying(false);
    if (cur >= last) setIndex(-1);
    setPlaying(true);
  };

  if (!before || !diff || !after) {
    return createPortal(
      <div className="fixed inset-0 z-[90] grid place-items-center bg-bg p-6 text-center text-muted" role="dialog" aria-label="How the trip changed">
        <div>
          <p>No plan has been saved for this trip yet.</p>
          <button onClick={onClose} className="mt-4 rounded-full border border-line px-4 py-2 text-fg">
            Close
          </button>
        </div>
      </div>,
      document.body,
    );
  }

  const bookingChanges = diff.resAdded.length + diff.resRemoved.length + diff.resChanged.length;
  const beforeDate = shortDate(before.at);
  const afterDate = snaps.after ? shortDate(snaps.after.at) : "now";
  const canRetakeBefore = !trip.meta.endDate || today <= trip.meta.endDate;
  const marks: Marks = {
    added: new Set(diff.added.map((i) => i.id)),
    removed: new Set(diff.removed.map((i) => i.id)),
    moved: new Map(diff.moved.map((m) => [m.id, m])),
    retimed: new Map(diff.retimed.map((r) => [r.id, r])),
    renamed: new Map(diff.renamed.map((r) => [r.id, r])),
    active,
  };
  const lines = storyLines(diff, L);

  return createPortal(
    <div ref={root} className="fixed inset-0 z-[90] overflow-x-hidden overflow-y-auto bg-bg" role="dialog" aria-label="How the trip changed">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-bg/95 px-4 py-3 backdrop-blur">
        <button onClick={onClose} aria-label="Close time-lapse" className="grid size-9 shrink-0 place-items-center rounded-full hover:bg-surface-2">
          <X className="size-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-[19px] leading-tight">How the trip changed</h2>
          <p className="truncate text-[12px] text-muted">
            Plan on {beforeDate} vs {afterDate}
          </p>
        </div>
        {onLog && <ChangesViews view="lapse" onLog={onLog} onTimeLapse={() => undefined} className="shrink-0" />}
      </header>

      <main className="mx-auto w-full max-w-3xl space-y-7 px-4 py-6 pb-28 sm:px-6">
        {before.partial && (
          <p className="text-[13px] text-muted">
            Some early changes weren't kept, so this starts from {oldestAt ? shortDate(oldestAt) : "when the log begins"}.
          </p>
        )}

        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Stat label="Stops added" n={diff.added.length} />
          <Stat label="Stops dropped" n={diff.removed.length} />
          <Stat label="Moved to another day" n={diff.moved.length} />
          <Stat label="Retimed" n={diff.retimed.length} />
          <Stat label="Bookings changed" n={bookingChanges} />
        </dl>

        <ul className="space-y-1.5 text-[15px]">
          {lines.map((line) => (
            <li key={line} className="flex gap-2">
              <span className="text-accent" aria-hidden>
                ●
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{line}</span>
            </li>
          ))}
        </ul>

        <section aria-label="Days">
          <h3 className="mb-2 font-display text-[18px]">Days</h3>
          <div className="space-y-3">
            {diff.days.map((d) => (
              <SectionBlock key={d.date} title={L.dayTitle(d.date)} before={d.before} after={d.after} changes={d.changes} marks={marks} L={L} />
            ))}
          </div>
        </section>

        {diff.lists.length > 0 && (
          <section aria-label="Lists">
            <h3 className="mb-2 font-display text-[18px]">Lists</h3>
            <div className="space-y-3">
              {diff.lists.map((l) => (
                <SectionBlock key={l.section} title={L.section(l.section)} before={l.before} after={l.after} changes={l.changes} marks={marks} L={L} />
              ))}
            </div>
          </section>
        )}

        {bookingChanges > 0 && <Bookings diff={diff} L={L} />}

        {!readOnly && (
          <section className="flex flex-col gap-2 border-t border-line pt-5 sm:flex-row sm:justify-end">
            {canRetakeBefore && (
              <button onClick={retakeBefore} className="rounded-full border border-line px-4 py-2.5 text-[14px] font-semibold text-muted hover:text-fg">
                Retake &quot;before&quot; now
              </button>
            )}
            <button onClick={() => snapshotTrip(doc, "after", true)} className="rounded-full bg-accent px-4 py-2.5 text-[14px] font-bold text-on-accent">
              Take &quot;after&quot; now
            </button>
          </section>
        )}
      </main>

      {steps.length > 0 && (
        <div className="sticky bottom-0 z-10 border-t border-line bg-bg/95 backdrop-blur">
          <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
            <button
              onClick={onPlayToggle}
              className="flex shrink-0 items-center gap-2 rounded-full bg-accent px-4 py-2 text-[14px] font-bold text-on-accent"
            >
              {playing ? <Pause className="size-4" /> : cur >= last ? <RotateCcw className="size-4" /> : <Play className="size-4" />}
              {playing ? "Pause" : cur >= last ? "Restart" : cur >= 0 ? "Resume" : "Play"}
            </button>
            <p aria-live="polite" className="min-w-0 flex-1 text-[14px] leading-snug">
              {cur >= 0 ? steps[cur].caption : "Replay every change, one at a time"}
            </p>
            <span className="shrink-0 text-[12px] text-muted tabular-nums">
              {Math.max(0, cur + 1)}/{steps.length}
            </span>
          </div>
        </div>
      )}

    </div>,
    document.body,
  );
}

interface Marks {
  added: Set<string>;
  removed: Set<string>;
  moved: Map<string, MovedStop>;
  retimed: Map<string, RetimedStop>;
  renamed: Map<string, RenamedStop>;
  active: string | undefined;
}

function Stat({ label, n }: { label: string; n: number }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-3">
      <dt className="text-[12px] leading-tight text-muted">{label}</dt>
      <dd className="mt-1.5 font-display text-[28px] leading-none tabular-nums">{n}</dd>
    </div>
  );
}

function SectionBlock({
  title,
  before,
  after,
  changes,
  marks,
  L,
}: {
  title: string;
  before: SnapItem[];
  after: SnapItem[];
  changes: number;
  marks: Marks;
  L: Labels;
}) {
  if (changes === 0) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-line px-4 py-2.5 text-[14px] text-muted">
        <span className="truncate">{title}</span>
        <span className="shrink-0">No changes</span>
      </div>
    );
  }
  // Dropped stops, grouped: "Dropped", then one group per day they moved to
  const groups = new Map<string, SnapItem[]>();
  for (const i of before) {
    if (!marks.removed.has(i.id) && !marks.moved.has(i.id)) continue;
    const label = marks.removed.has(i.id) ? "Dropped" : `Moved to ${L.section(marks.moved.get(i.id)!.to)}`;
    groups.set(label, [...(groups.get(label) ?? []), i]);
  }
  const groupOrder = [...groups.keys()].sort((a, b) => (a === "Dropped" ? -1 : b === "Dropped" ? 1 : a.localeCompare(b)));
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <h4 className="mb-2 font-display text-[16px]">{title}</h4>
      <ul className="space-y-1">
        {after.map((i) => (
          <StopRow key={i.id} item={i} marks={marks} L={L} />
        ))}
      </ul>
      {groupOrder.map((label) => (
        <div key={label} className="mt-3">
          <p className="mb-1 text-[11px] font-semibold tracking-wide text-muted uppercase">{label}</p>
          <ul className="space-y-1">
            {groups.get(label)!.map((i) => {
              const on = marks.active === `tl-gone-${i.id}`;
              return (
                <li key={i.id} data-step={`tl-gone-${i.id}`} className={`rounded-xl px-2.5 py-1.5 text-[14px] text-muted line-through opacity-60 transition-all duration-500 motion-reduce:transition-none ${on ? "bg-accent/15 opacity-100 ring-2 ring-accent" : ""}`}>
                  {i.name}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function StopRow({ item, marks, L }: { item: SnapItem; marks: Marks; L: Labels }) {
  const target = `tl-${item.id}`;
  const on = marks.active === target;
  const isNew = marks.added.has(item.id);
  const mv = marks.moved.get(item.id);
  const rt = marks.retimed.get(item.id);
  const rn = marks.renamed.get(item.id);
  let badge: ReactNode = null;
  if (isNew) badge = <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-on-accent">+ New</span>;
  else if (mv) badge = <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">from {L.section(mv.from)}</span>;
  const time = rt ? (
    <>
      {rt.from.startTime && <s className="text-muted">{rt.from.startTime}</s>}
      {rt.from.startTime && " → "}
      <span>{rt.to.startTime ?? "no set time"}</span>
    </>
  ) : (
    item.startTime && <span className="text-muted">{item.startTime}</span>
  );
  return (
    <li
      data-step={target}
      className={`rounded-xl px-2.5 py-2 transition-all duration-500 motion-reduce:transform-none motion-reduce:transition-none ${on ? "scale-[1.02] bg-accent/15 ring-2 ring-accent motion-reduce:scale-100" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {/* Notes can be long and hold links with no spaces: wrap anywhere, keep their line breaks, cap at 4 lines */}
        <span className={`max-w-full min-w-0 text-[15px] leading-snug [overflow-wrap:anywhere] ${item.kind === "note" ? "line-clamp-4 whitespace-pre-line" : ""}`}>{item.name}</span>
        {badge}
      </div>
      {(time || rn) && (
        <p className="mt-0.5 text-[12px] tabular-nums [overflow-wrap:anywhere]">
          {time}
          {rn && <span className="text-muted">{time ? " · " : ""}was {rn.from}</span>}
        </p>
      )}
    </li>
  );
}

const FIELD_WORD: Record<string, string> = { date: "dates", time: "times", from: "departure", to: "arrival" };

function Bookings({ diff, L }: { diff: SnapshotDiff; L: Labels }) {
  const when = (b: SnapBooking) => (b.startDate ? ` · ${L.short(b.startDate)}` : "");
  const rows: { key: string; text: string; tone: "new" | "gone" | "changed" }[] = [
    ...diff.resAdded.map((b) => ({ key: `a-${b.id}`, text: `${b.title}${when(b)}`, tone: "new" as const })),
    ...diff.resRemoved.map((b) => ({ key: `r-${b.id}`, text: `${b.title}${when(b)}`, tone: "gone" as const })),
    ...diff.resChanged.map((c: BookingChange) => ({ key: `c-${c.id}`, text: `${c.title}: ${c.fields.map((f) => FIELD_WORD[f]).join(", ")} changed`, tone: "changed" as const })),
  ];
  const mark = { new: "+", gone: "−", changed: "~" };
  const tone = { new: "text-accent", gone: "text-muted line-through", changed: "" };
  return (
    <section aria-label="Bookings">
      <h3 className="mb-2 font-display text-[18px]">Bookings</h3>
      <ul className="space-y-1.5 rounded-2xl border border-line bg-surface p-4 text-[14px]">
        {rows.map((r) => (
          <li key={r.key} className={`flex gap-2 ${tone[r.tone]}`}>
            <span className="w-3 shrink-0 font-bold" aria-hidden>
              {mark[r.tone]}
            </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">{r.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
