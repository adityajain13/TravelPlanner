import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Crosshair, EyeOff, Moon, MoonStar, PanelBottom, PanelLeft, PanelLeftDashed, Plane, RectangleHorizontal, Pill, Clock, Hourglass, Sun, X, Sparkles, Loader2, Check, Luggage, CalendarPlus } from "lucide-react";
import { useIsPhone, useTravelMode } from "../lib/travelMode";
import type * as Y from "yjs";
import { readTrip } from "../lib/trips";
import { downloadIcs } from "../lib/ics";
import { withNotes, tidyNotes } from "../lib/tidyNotes";
import { useTheme, type Theme } from "../lib/theme";
import { useSettings, type Settings, type SettingsScope } from "../lib/settings";
import { useMe, useTripLayout, type TripLayout } from "../lib/protoTripLayout";
import { isApple, useNavApp, type NavApp } from "../lib/navApp";

/** App settings (this device). Grouped into sections; each option is a selectable segmented control. */
export function SettingsDialog({
  onClose,
  scope,
  doc,
  tripId,
  people = [],
}: {
  onClose: () => void;
  scope?: SettingsScope | null;
  doc?: Y.Doc;
  /** The trip being viewed (with doc): its travellers pick "You are" for Ideas */
  tripId?: string;
  people?: string[];
}) {
  const [settings, update, where] = useSettings(scope);
  const [theme, , setTheme] = useTheme();
  const [travel, setTravel] = useTravelMode();
  const [layout, setLayout] = useTripLayout();
  const [nav, setNav] = useNavApp();
  const phone = useIsPhone();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[100] grid grid-cols-[minmax(0,1fr)] place-items-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Settings" onClick={(e) => e.stopPropagation()} className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl border border-line bg-surface p-6 shadow-2xl max-sm:p-5">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="font-display text-2xl">Settings</h2>
          <button onClick={onClose} className="grid size-9 place-items-center rounded-full border border-line text-muted hover:text-fg" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>

        <Section title="Display" first>
          <AppearanceRow theme={theme} onPick={setTheme} />
          <NavAppRow value={nav} onPick={setNav} />
          {doc && <TripLayoutRow value={layout} onPick={setLayout} />}
          {doc && layout === "b" && people.length >= 2 && <WhoRow tripId={tripId} people={people} />}
          {phone && <TravelModeRow travel={travel} setTravel={setTravel} onClose={onClose} />}
        </Section>
        <Section title="Map">
          <PinClickRow value={settings.pinClick} onPick={(k) => update({ pinClick: k })} />
          <FlightPathsRow value={settings.flightPaths} onPick={(k) => update({ flightPaths: k })} />
          <WalkRow value={settings.walkMinutes} onPick={(k) => update({ walkMinutes: k })} />
        </Section>
        <Section title="Itinerary">
          <TimingRow value={settings.timing} onPick={(k) => update({ timing: k })} />
          <BookingStyleRow value={settings.bookingStyle} onPick={(k) => update({ bookingStyle: k })} />
          {/* The contents column only shows on wide screens, so the choice is hidden on phones */}
          {!phone && <ContentsRow value={settings.contentsWidth} onPick={(k) => update({ contentsWidth: k })} />}
        </Section>
        {(doc || scope) && (
          <Section title="Trip tools">
            {doc && <CalendarRow doc={doc} />}
            {scope && <TidyNotesRow doc={scope.doc} />}
          </Section>
        )}
        <p className="mt-6 text-[12px] text-muted">
          {where === "trip" ? "Saved to your account for this trip; appearance and layout are saved on this device." : "Settings are saved on this device."}
        </p>
      </div>
    </div>,
    document.body,
  );
}

/** A labelled group of setting rows. The first section has no top border. */
function Section({ title, first, children }: { title: string; first?: boolean; children: React.ReactNode }) {
  return (
    <section className={first ? undefined : "mt-6 border-t border-line pt-5"}>
      <h3 className="mb-3 text-[11px] font-bold tracking-wider text-muted uppercase">{title}</h3>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

function AppearanceRow({ theme, onPick }: { theme: Theme; onPick: (t: Theme) => void }) {
  const themes: { key: Theme; icon: React.ReactNode; short: string; hint: string }[] = [
    { key: "light", icon: <Sun />, short: "Light", hint: "Light background" },
    { key: "dark", icon: <Moon />, short: "Dark", hint: "Dark grey background" },
    { key: "amoled", icon: <MoonStar />, short: "Black", hint: "True black, for OLED screens" },
  ];
  return <Row title="Appearance" hint={themes.find((t) => t.key === theme)!.hint} value={theme} options={themes} onPick={onPick} />;
}

/** Which app opens for Directions, on this device. Apple Maps only shows on Apple devices. */
function NavAppRow({ value, onPick }: { value: NavApp; onPick: (k: NavApp) => void }) {
  const options: { key: NavApp; short: string }[] = [
    { key: "ask", short: "Ask" },
    { key: "google", short: "Google" },
    { key: "waze", short: "Waze" },
    ...(isApple() ? [{ key: "apple" as const, short: "Apple" }] : []),
  ];
  return (
    <Row
      title="Navigation app"
      hint="Which app opens when you tap Directions. Ask lets you pick each time."
      value={value}
      options={options}
      onPick={onPick}
    />
  );
}

/** Preview of the trip page layouts (Current / A / B), saved on this device. Shown where a trip is open. */
function TripLayoutRow({ value, onPick }: { value: TripLayout; onPick: (k: TripLayout) => void }) {
  return (
    <Row
      title="Trip layout"
      hint="Preview of new layouts. A: pick a day or list to focus on. B: no sidebar, an Ideas area and ideas beside each day (desktop)."
      value={value}
      options={[
        { key: "current", short: "Current" },
        { key: "a", short: "A" },
        { key: "b", short: "B" },
      ]}
      onPick={onPick}
    />
  );
}

/** Which traveller "I" am on this trip, for Ideas votes and interest. Saved on this device, per trip. */
function WhoRow({ tripId, people }: { tripId?: string; people: string[] }) {
  const [me, setMe] = useMe(tripId, people);
  return (
    <Row
      title="You are"
      hint="Whose answers you give in Ideas polls, on this device."
      value={me ?? people[0]}
      options={people.map((p) => ({ key: p, short: p }))}
      onPick={setMe}
    />
  );
}

function TravelModeRow({ travel, setTravel, onClose }: { travel: boolean; setTravel: ReturnType<typeof useTravelMode>[1]; onClose: () => void }) {
  return (
    <Row
      title="Travel mode"
      hint={travel ? "Today first, big buttons, no photos" : "Quick and light on battery, for the road"}
      value={travel ? "on" : "off"}
      options={[
        { key: "off", icon: <PanelBottom />, short: "Off" },
        { key: "on", icon: <Luggage />, short: "On" },
      ]}
      onPick={(k) => (setTravel(k === "on"), k === "on" && onClose())}
    />
  );
}

function PinClickRow({ value, onPick }: { value: Settings["pinClick"]; onPick: (k: Settings["pinClick"]) => void }) {
  const options: { key: Settings["pinClick"]; icon: React.ReactNode; short: string; title: string; hint: string }[] = [
    { key: "focus", icon: <Crosshair />, short: "Zoom", title: "Zoom to the pin", hint: "Zooms in and opens its card" },
    { key: "card", icon: <PanelBottom />, short: "Card", title: "Just open the card", hint: "Opens its card; map stays put" },
  ];
  return <Row title="Clicking a pin on the map" hint={options.find((o) => o.key === value)!.hint} value={value} options={options} onPick={onPick} />;
}

function FlightPathsRow({ value, onPick }: { value: Settings["flightPaths"]; onPick: (k: Settings["flightPaths"]) => void }) {
  return (
    <Row
      title="Flight paths on the map"
      hint={value === "show" ? "Arcs between the airports you fly" : "Airport pins only, no arcs"}
      value={value}
      options={[
        { key: "show", icon: <Plane />, short: "Show" },
        { key: "hide", icon: <EyeOff />, short: "Hide" },
      ]}
      onPick={onPick}
    />
  );
}

/** Row keys are strings (the Row component's contract); they map back to minutes. */
function WalkRow({ value, onPick }: { value: Settings["walkMinutes"]; onPick: (k: Settings["walkMinutes"]) => void }) {
  const mins: Settings["walkMinutes"][] = [5, 10, 15, 20];
  return (
    <Row
      title="Walking areas"
      hint="How far the eye button on a stop reaches on foot"
      value={String(value) as `${Settings["walkMinutes"]}`}
      options={mins.map((m) => ({ key: `${m}` as `${Settings["walkMinutes"]}`, short: `${m} min` }))}
      onPick={(k) => onPick(Number(k) as Settings["walkMinutes"])}
    />
  );
}

function ContentsRow({ value, onPick }: { value: Settings["contentsWidth"]; onPick: (k: Settings["contentsWidth"]) => void }) {
  return (
    <Row
      title="Contents column"
      hint={value === "thick" ? "Every day with its stops" : "Icons and day numbers only"}
      value={value}
      options={[
        { key: "thick", icon: <PanelLeft />, short: "Thick" },
        { key: "thin", icon: <PanelLeftDashed />, short: "Thin" },
      ]}
      onPick={onPick}
    />
  );
}

function BookingStyleRow({ value, onPick }: { value: Settings["bookingStyle"]; onPick: (k: Settings["bookingStyle"]) => void }) {
  return (
    <Row
      title="Bookings in a day"
      hint={value === "card" ? "Slim cards, lined up with the stops" : "Small pills under the stops"}
      value={value}
      options={[
        { key: "card", icon: <RectangleHorizontal />, short: "Card" },
        { key: "pill", icon: <Pill />, short: "Pill" },
      ]}
      onPick={onPick}
    />
  );
}

function TimingRow({ value, onPick }: { value: Settings["timing"]; onPick: (k: Settings["timing"]) => void }) {
  return (
    <Row
      title="Stop times"
      hint={value === "set" ? "You type each stop's start and end" : "Worked out from each stop's length and travel"}
      value={value}
      options={[
        { key: "set", icon: <Clock />, short: "Set" },
        { key: "auto", icon: <Hourglass />, short: "Auto" },
      ]}
      onPick={onPick}
    />
  );
}

/** Export the trip as a calendar file. View-only people can export too, so no readOnly check. */
function CalendarRow({ doc }: { doc: Y.Doc }) {
  return (
    <div>
      <p className="text-[15px] font-bold">Calendar</p>
      <p className="mt-0.5 text-[13px] text-muted">An .ics file of days, timed stops and bookings for Google, Apple or Outlook.</p>
      <button
        onClick={() => downloadIcs(readTrip(doc))}
        className="mt-2.5 flex items-center justify-center gap-1.5 rounded-lg border border-line bg-bg px-3 py-1.5 text-[12px] font-bold tracking-wider text-fg uppercase whitespace-nowrap transition-colors hover:border-accent/60 [&>svg]:size-3.5"
      >
        <CalendarPlus className="text-accent" />
        Download .ics
      </button>
    </div>
  );
}

/** One-off action: put every emailed booking's notes in the standard layout again. */
function TidyNotesRow({ doc }: { doc: Y.Doc }) {
  const [run, setRun] = useState<{ done: number; total: number; changed?: number; failed?: number } | null>(null);
  const count = withNotes(readTrip(doc).reservations).length;
  const busy = run != null && run.changed == null;
  const go = async () => {
    const list = withNotes(readTrip(doc).reservations);
    setRun({ done: 0, total: list.length });
    const { changed, failed } = await tidyNotes(doc, list, (done, total) => setRun({ done, total }));
    setRun({ done: list.length, total: list.length, changed, failed });
  };
  return (
    <div>
      <p className="text-[15px] font-bold">Booking notes</p>
      <p className="mt-0.5 text-[13px] text-muted">
        {busy
          ? `Formatting ${run.done + 1} of ${run.total}…`
          : run?.changed != null
            ? [run.changed ? `Reformatted ${run.changed} of ${run.total}` : "Already in the standard layout", run.failed ? `${run.failed} couldn't be reached, try again` : ""].filter(Boolean).join(" · ")
            : count
              ? `Seat, class, baggage… in one layout (${count} with notes)`
              : "No booking notes yet"}
      </p>
      <button
        onClick={go}
        disabled={busy || !count || !navigator.onLine}
        className="mt-2.5 flex items-center justify-center gap-1.5 rounded-lg border border-line bg-bg px-3 py-1.5 text-[12px] font-bold tracking-wider text-fg uppercase whitespace-nowrap transition-colors hover:border-accent/60 disabled:opacity-50 [&>svg]:size-3.5"
      >
        {busy ? <Loader2 className="animate-spin" /> : run?.changed != null ? <Check className="text-accent" /> : <Sparkles className="text-accent" />}
        {busy ? "Working" : "Format now"}
      </button>
    </div>
  );
}

/** A setting row: title and hint on top, a full-width sliding segmented switch below. */
function Row<K extends string>({ title, hint, value, options, onPick }: { title: string; hint: string; value: K; options: { key: K; icon?: React.ReactNode; short: string }[]; onPick: (k: K) => void }) {
  const at = Math.max(0, options.findIndex((o) => o.key === value));
  return (
    <div>
      <p className="text-[15px] font-bold">{title}</p>
      <p className="mt-0.5 text-[13px] text-muted">{hint}</p>
      <div
        className="relative mt-2.5 grid w-full rounded-lg border border-line bg-bg p-0.5"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
        role="radiogroup"
        aria-label={title}
      >
        {/* The green thumb slides between equal-width segments */}
        <span
          aria-hidden
          className="absolute inset-y-0.5 left-0.5 rounded-md bg-accent transition-transform duration-300 ease-out"
          style={{ width: `calc((100% - 4px) / ${options.length})`, transform: `translateX(${at * 100}%)` }}
        />
        {options.map((o) => {
          const on = value === o.key;
          return (
            <button
              key={o.key}
              role="radio"
              aria-checked={on}
              onClick={() => onPick(o.key)}
              className={`relative z-10 flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[12px] font-bold tracking-wider whitespace-nowrap uppercase transition-colors duration-300 [&>svg]:size-3.5 ${on ? "text-on-accent" : "text-muted hover:text-fg"}`}
            >
              {o.icon}
              {o.short}
            </button>
          );
        })}
      </div>
    </div>
  );
}
