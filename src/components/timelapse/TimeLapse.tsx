import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as Y from "yjs";
import { Clapperboard, Pause, Play, RotateCcw } from "lucide-react";
import { diffSnapshots, liveSnapshot, readSnapshots, type BookingChange, type SnapBooking, type SnapshotDiff } from "../../lib/snapshots";
import { readTrip, snapshotTrip } from "../../lib/trips";
import { historyArray } from "../../lib/history";
import { dtf } from "../../lib/intl";
import { askConfirm } from "../ConfirmDialog";
import { cityOf, tripCities, tripCitiesQuick, type CityHit } from "../../lib/tripCities";
import { makeLabels, storyLines, tellStory, type Labels, type Story, type StoryDay, type StoryStop } from "./story";
import { lapseStops, type LapseFlight, type LapseStop } from "./route";
import { savedPaths } from "../../lib/routing";
import { airportsNow, flightAirports, flightArc, flightInstant, loadAirports } from "../../lib/airports";
import { GettingReady } from "./GettingReady";
import { EmptyState } from "../EmptyState";

const SaveVideo = lazy(() => import("./SaveVideo").then((m) => ({ default: m.SaveVideo })));
const LapseMap = lazy(() => import("./LapseMap").then((m) => ({ default: m.LapseMap })));

/*
 * The trip as a time-lapse: a map where every stop lands in the order you went, and a page on what changed since the
 * plan saved before the trip.
 */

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

/** The map and the What changed page, inside ChangesScreen. The map keeps its place while another tab is up. */
export function TimeLapse({ tripId, doc, today, readOnly, view }: { tripId: string; doc: Y.Doc; today: string; readOnly: boolean; view: "map" | "changes" | "log" }) {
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
        trip.items.map((i) => [i.id, { group: (i as { groupOverride?: string }).groupOverride, priced: !!i.google?.priceLevel, passing: !!i.waypoint || !!i.restAt, waypoint: !!i.waypoint }]),
      ),
    [trip.items],
  );
  // With no plan saved before the trip there's nothing to compare, but the map still plays
  const story: Story | null = useMemo(() => (after ? tellStory(before ?? after, after, facts, cities) : null), [before, after, facts, cities]);
  // Airports are looked up in a table that loads on its own; the map waits for it (a trip without flights doesn't need it)
  const [airports, setAirports] = useState(airportsNow);
  const [noAirports, setNoAirports] = useState(false);
  const flies = trip.reservations.some((r) => r.type === "flight");
  useEffect(() => {
    if (flies && !airports) loadAirports().then((db) => setAirports(db), () => setNoAirports(true));
  }, [flies, airports]);
  const flights = useMemo(() => {
    const out = new Map<string, LapseFlight>(); // one per flight, not per passenger
    for (const r of airports ? trip.reservations : []) {
      const ends = flightAirports(r, airports!);
      if (!ends || !r.startDate) continue;
      const [from, to] = ends;
      const departs = flightInstant(r, "dep") ?? Date.parse(r.startDate);
      out.set(`${from.code}>${to.code}@${r.startDate}`, { from, to, startDate: r.startDate, endDate: r.endDate ?? r.startDate, departs, arrives: Math.max(departs + 1, flightInstant(r, "arr") ?? 0), arc: flightArc(from, to) });
    }
    return [...out.values()];
  }, [trip.reservations, airports]);
  const [sightsOnly, setSightsOnly] = useState(false);
  const stopsFor = useCallback(
    (only: boolean) => (after && story ? lapseStops(after, story, trip.meta.dayColors, savedPaths(doc), { sightsOnly: only, passing: new Set([...facts].filter(([, f]) => f.waypoint).map(([id]) => id)), bookings: trip.reservations, flights }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [after, story, trip.meta.dayColors, trip.reservations, flights, doc, tick, facts],
  );
  const fresh = useMemo(() => stopsFor(sightsOnly), [stopsFor, sightsOnly]);
  const [saving, setSaving] = useState(false);
  const hasBoth = !!story?.days.some((d) => d.stops.length) && !!story?.days.some((d) => d.others.length);

  // The map loads when it's first looked at, not behind the other page
  const [seen, setSeen] = useState(view === "map");
  if (view === "map" && !seen) setSeen(true);
  // How many stops have landed; one more than there are is the end, over the whole trip
  const [at, setAt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [speed, setSpeed] = useState(1);
  // Starts by itself, unless the device asks for less motion
  const [playing, setPlaying] = useState(() => !reducedMotion());
  // Something synced in later doesn't start it over: the stops stay as they were once the map has loaded for them
  const kept = useRef(fresh);
  if (!loaded || !kept.current.length) kept.current = fresh;
  const stops = kept.current;
  const shown = Math.min(at, stops.length);
  const cur = shown > 0 ? stops[shown - 1] : undefined;
  const done = stops.length > 0 && at > stops.length;
  useEffect(() => {
    if (done) setPlaying(false);
  }, [done]);

  const retakeBefore = async () => {
    if (await askConfirm({ title: "Retake the before plan?", body: "It replaces the saved \"before\" plan with the trip as it is right now.", confirmLabel: "Retake", danger: false }))
      snapshotTrip(doc, "before", true);
  };

  const onPlayToggle = () => {
    if (playing) return setPlaying(false);
    if (done) setAt(0);
    setPlaying(true);
  };

  if (!after || !story || (!before && !stops.length)) {
    return view === "log" ? null : (
      <div className="absolute inset-0 grid place-items-center">
        <EmptyState art="compass" title="No pins to play">Stops with a place on the map show up here.</EmptyState>
      </div>
    );
  }

  const bookingChanges = diff ? diff.resAdded.length + diff.resRemoved.length + diff.resChanged.length : 0;
  const afterDate = snaps.after ? shortDate(snaps.after.at) : "now";
  const canRetakeBefore = !trip.meta.endDate || today <= trip.meta.endDate;
  const lines = storyLines(story, L);

  return (
    <>
      {seen && (
        <div className={`absolute inset-0 flex flex-col ${view === "map" ? "" : "invisible"}`} inert={view !== "map"}>
          <div className="relative min-h-0 flex-1">
            {flies && !airports && !noAirports ? <GettingReady /> : stops.length ? (
              <Suspense fallback={<GettingReady />}>
                <LapseMap stops={stops} at={at} playing={playing && view === "map"} speed={speed} onAt={setAt} onPause={() => setPlaying(false)} onLoaded={setLoaded} />
              </Suspense>
            ) : (
              <div className="grid h-full place-items-center">
                <EmptyState art="compass" title="No pins to play">Stops with a place on the map show up here.</EmptyState>
              </div>
            )}
            {stops.length > 1 && (
              <button
                onClick={() => (setPlaying(false), setSaving(true))}
                className="absolute top-3 left-3 z-10 flex items-center gap-1.5 rounded-full bg-bg/80 px-3 py-2 text-[13px] font-semibold text-muted backdrop-blur hover:text-fg"
              >
                <Clapperboard className="size-4" aria-hidden /> Save video
              </button>
            )}
            {hasBoth && (
              <button
                aria-pressed={sightsOnly}
                onClick={() => {
                  setSightsOnly(!sightsOnly);
                  setLoaded(false);
                  setAt(0);
                  setPlaying(true);
                }}
                className={`absolute top-3 right-3 z-10 rounded-full px-3 py-2 text-[13px] font-semibold backdrop-blur ${sightsOnly ? "bg-accent text-on-accent" : "bg-bg/80 text-muted hover:text-fg"}`}
              >
                Sights only
              </button>
            )}
          </div>
          {stops.length > 0 && (
            <div className="border-t border-line pb-[env(safe-area-inset-bottom)]">
              <div className="mx-auto max-w-3xl px-4 pt-2 pb-3 sm:px-6">
                <input
                  type="range"
                  min={0}
                  max={stops.length + 1}
                  value={at}
                  disabled={!loaded}
                  onChange={(e) => (setPlaying(false), setAt(Number(e.target.value)))}
                  aria-label="Place in the trip"
                  aria-valuetext={cur ? `${L.dayTitle(cur.date)}, ${cur.name}` : "Start"}
                  className="h-6 w-full cursor-pointer accent-[var(--accent)]"
                />
                <div className="flex items-center gap-3">
                  <button onClick={onPlayToggle} disabled={!loaded} className="disabled:opacity-50 flex shrink-0 items-center gap-2 rounded-full bg-accent px-4 py-2 text-[14px] font-bold text-on-accent">
                    {playing ? <Pause className="size-4" /> : done ? <RotateCcw className="size-4" /> : <Play className="size-4" />}
                    {playing ? "Pause" : done ? "Again" : "Play"}
                  </button>
                  <Caption cur={cur} done={done} stops={stops} days={story.days.length} cities={cities} L={L} />
                  <button
                    onClick={() => setSpeed(speed === 4 ? 1 : speed * 2)}
                    aria-label={`Speed ${speed}×, change`}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] font-semibold tabular-nums ${speed > 1 ? "bg-accent/15 text-accent" : "bg-surface-2 text-muted hover:text-fg"}`}
                  >
                    {speed}×
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {saving && (
        <Suspense fallback={null}>
          <SaveVideo
            title={trip.meta.title || "My trip"}
            stopsFor={stopsFor}
            hasBoth={hasBoth}
            caption={(all, n) => captionOf(n > 0 ? all[Math.min(n, all.length) - 1] : undefined, n > all.length, all, story.days.length, cities, L)}
            onClose={() => setSaving(false)}
          />
        </Suspense>
      )}

      {view === "changes" && before && diff && (
      <div className="absolute inset-0 overflow-x-hidden overflow-y-auto">
      <main className="mx-auto w-full max-w-3xl space-y-7 px-4 py-6 sm:px-6">
        <p className="text-[13px] text-muted">
          Plan on {shortDate(before.at)} vs {afterDate}
        </p>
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
              <DayBlock key={d.date} day={d} L={L} />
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
      </div>
      )}
    </>
  );
}

/** The two lines under the map: the day and city, and the stop that just landed. At the end, the trip in one line. */
function captionOf(cur: LapseStop | undefined, done: boolean, stops: LapseStop[], days: number, cities: CityHit[], L: Labels): [string, string] {
  if (!cur) return ["The whole trip", "Stop by stop"];
  if (!done) return [[L.dayTitle(cur.date), cityOf(cur.lat, cur.lng, cities)?.name].filter(Boolean).join(" · "), cur.name];
  const sights = new Set(stops.filter((s) => s.type === "sight").map((s) => s.name)).size;
  return ["That was the trip", [sights > 0 && `${sights} ${sights === 1 ? "sight" : "sights"}`, stops.some((s) => s.type !== "sight") && `${stops.length} stops`, cities.length > 1 && `${cities.length} cities`, `${days} days`].filter(Boolean).join(" · ")];
}

function Caption({ cur, done, stops, days, cities, L }: { cur?: LapseStop; done: boolean; stops: LapseStop[]; days: number; cities: CityHit[]; L: Labels }) {
  const [top, main] = captionOf(cur, done, stops, days, cities, L);
  return (
    <div aria-live="polite" className="min-w-0 flex-1">
      <p className="truncate text-[12px] text-muted">{top}</p>
      <p className="flex items-center gap-2 text-[15px] leading-snug font-semibold">
        <span className="truncate">{main}</span>
        {!done && cur?.from && <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">Planned for {L.day(cur.from)}</span>}
      </p>
    </div>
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

function DayBlock({ day, L }: { day: StoryDay; L: Labels }) {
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
          <StopRow key={s.item.id} stop={s} L={L} />
        ))}
      </ul>
      {skipped.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-[11px] font-semibold tracking-wide text-muted uppercase">Skipped</p>
          <ul className="space-y-1">
            {skipped.map((i) => (
              <li key={i.id} className="px-2.5 py-1.5 text-[14px] text-muted line-through [overflow-wrap:anywhere]">
                {i.name}
              </li>
            ))}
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

function StopRow({ stop, L }: { stop: StoryStop; L: Labels }) {
  const { item, how, from } = stop;
  return (
    <li className="flex flex-wrap items-center gap-2 px-2.5 py-2">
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
