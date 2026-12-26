import { useEffect, useMemo, useRef, useState } from "react";
import { ChangesViews } from "../HistoryDialog";
import { createPortal } from "react-dom";
import type * as Y from "yjs";
import { Pause, Play, RotateCcw, X } from "lucide-react";
import { diffSnapshots, liveSnapshot, readSnapshots, type BookingChange, type SnapBooking, type SnapshotDiff } from "../../lib/snapshots";
import { readTrip, snapshotTrip } from "../../lib/trips";
import { historyArray } from "../../lib/history";
import { dtf } from "../../lib/intl";
import { askConfirm } from "../ConfirmDialog";
import { tripCities, tripCitiesQuick, type CityHit } from "../../lib/tripCities";
import { makeLabels, playSteps, storyLines, tellStory, type Labels, type Story, type StoryDay, type StoryStop } from "./story";

/* Full-screen "how the trip changed": the plan saved before the trip against how it ended up. */

/** Long enough to read a caption with a few names in it. */
const STEP_MS = 2000;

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

export function TimeLapse({ tripId, doc, today, readOnly, onClose, onLog }: { tripId: string; doc: Y.Doc; today: string; readOnly: boolean; onClose: () => void; /** Switch to the change log. */ onLog?: () => void }) {
  const tick = useDocTick(doc);
  const snaps = useMemo(() => readSnapshots(doc), [doc, tick]);
  const trip = useMemo(() => readTrip(doc), [doc, tick]);
  const oldestAt = useMemo(() => historyArray(doc).get(0)?.at, [doc, tick]);
  const live = useMemo(() => (snaps.after ? null : liveSnapshot(doc, "after", false)), [doc, snaps.after, tick]);
  const before = snaps.before;
  const after = snaps.after ?? live;
  const diff: SnapshotDiff | null = useMemo(() => (before && after ? diffSnapshots(before, after) : null), [before, after]);
  const L: Labels = useMemo(() => makeLabels(after?.startDate ?? before?.startDate), [after?.startDate, before?.startDate]);

  // The trip's cities: which stops in the plan were only a city's name, and where the detours went
  const [cities, setCities] = useState<CityHit[]>([]);
  useEffect(() => {
    let on = true;
    const take = (c: CityHit[]) => on && c.length > 0 && setCities(c);
    void tripCitiesQuick(tripId)
      .then(take)
      .then(() => tripCities(tripId))
      .then(take)
      .catch(() => undefined);
    return () => {
      on = false;
    };
  }, [tripId]);
  const facts = useMemo(
    () =>
      new Map(
        trip.items.map((i) => [i.id, { group: (i as { groupOverride?: string }).groupOverride, priced: !!i.google?.priceLevel, passing: !!i.waypoint || !!i.restAt }]),
      ),
    [trip.items],
  );
  const story: Story | null = useMemo(() => (before && after ? tellStory(before, after, facts, cities) : null), [before, after, facts, cities]);
  const steps = useMemo(() => (story ? playSteps(story, L) : []), [story, L]);

  const [index, setIndex] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const last = steps.length - 1;
  const cur = index >= 0 && index <= last ? index : -1;
  const active = useMemo(() => new Set(cur >= 0 ? steps[cur].targets : []), [steps, cur]);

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
    const [first] = active;
    if (!first || !root.current) return;
    const el = root.current.querySelector<HTMLElement>(`[data-step="${first}"]`);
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

  if (!before || !diff || !after || !story) {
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
  const lines = storyLines(story, L);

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

        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Planned and done" n={story.done} of={story.planned} />
          <Stat label="Added on the way" n={story.added} />
          <Stat label="Skipped" n={story.skipped.length} />
          <Stat label="Done another day" n={story.moved} />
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
            {story.days.map((d) => (
              <DayBlock key={d.date} day={d} active={active} L={L} />
            ))}
          </div>
        </section>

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
              {cur >= 0 ? steps[cur].caption : "Replay the trip, day by day"}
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

function Stat({ label, n, of }: { label: string; n: number; of?: number }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-3">
      <dt className="text-[12px] leading-tight text-muted">{label}</dt>
      <dd className="mt-1.5 font-display text-[28px] leading-none tabular-nums">
        {n}
        {!!of && <span className="text-[16px] text-muted"> of {of}</span>}
      </dd>
    </div>
  );
}

function DayBlock({ day, active, L }: { day: StoryDay; active: Set<string>; L: Labels }) {
  const { stops, skipped, others } = day;
  if (!stops.length && !skipped.length)
    return (
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-line px-4 py-2.5 text-[14px] text-muted">
        <span className="truncate">{L.dayTitle(day.date)}</span>
        <span className="shrink-0">{others.length ? "No sights" : "Nothing planned"}</span>
      </div>
    );
  const asPlanned = !skipped.length && stops.every((s) => s.how === "kept");
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h4 className="font-display text-[16px]">{L.dayTitle(day.date)}</h4>
        {asPlanned && <span className="shrink-0 text-[12px] text-muted">As planned</span>}
      </div>
      <ul className="space-y-1">
        {stops.map((s) => (
          <StopRow key={s.item.id} stop={s} on={active.has(`tl-${s.item.id}`)} L={L} />
        ))}
      </ul>
      {skipped.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-[11px] font-semibold tracking-wide text-muted uppercase">Skipped</p>
          <ul className="space-y-1">
            {skipped.map((i) => {
              const on = active.has(`tl-gone-${i.id}`);
              return (
                <li key={i.id} data-step={`tl-gone-${i.id}`} className={`rounded-xl px-2.5 py-1.5 text-[14px] text-muted line-through transition-all duration-500 [overflow-wrap:anywhere] motion-reduce:transition-none ${on ? "bg-accent/15 ring-2 ring-accent" : ""}`}>
                  {i.name}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {others.length > 0 && (
        <p className="mt-3 px-2.5 text-[12px] text-muted">
          Plus {others.length} {others.length === 1 ? "stop" : "stops"} for food, shops and getting around
        </p>
      )}
    </div>
  );
}

function StopRow({ stop, on, L }: { stop: StoryStop; on: boolean; L: Labels }) {
  const { item, how, from } = stop;
  return (
    <li
      data-step={`tl-${item.id}`}
      className={`flex flex-wrap items-center gap-2 rounded-xl px-2.5 py-2 transition-all duration-500 motion-reduce:transform-none motion-reduce:transition-none ${on ? "scale-[1.02] bg-accent/15 ring-2 ring-accent motion-reduce:scale-100" : ""}`}
    >
      <span className="max-w-full min-w-0 text-[15px] leading-snug [overflow-wrap:anywhere]">{item.name}</span>
      {how === "new" && <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-on-accent">+ New</span>}
      {how === "list" && <span className="rounded-full border border-accent/50 px-2 py-0.5 text-[11px] font-semibold text-accent">From your list</span>}
      {how === "moved" && <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">planned for {L.day(from!)}</span>}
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
