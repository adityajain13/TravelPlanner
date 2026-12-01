import { useEffect, useRef } from "react";
import type * as Y from "yjs";
import { api } from "./api";
import { addDays, todayISO } from "./dates";
import { AUTO, readTrip, saveReservation, type Reservation, type TripState } from "./trips";

/*
 * Live status for flight bookings (delays, new times, gates, belts, cancellations), from the
 * Worker's /api/flights/status (AeroDataBox). Quietly does nothing until the server has a key.
 */

/** Flight number from a booking title: "AC1 Toronto → Tokyo Haneda" → "AC1", "NH 110 …" → "NH110". */
export function flightNumberOf(r: Reservation): string | undefined {
  if (r.type !== "flight") return undefined;
  const m = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4}[A-Z]?)\b/.exec(r.title);
  return m ? `${m[1]}${m[2]}` : undefined;
}

/** A 3-letter airport code in parentheses ("Toronto Pearson (YYZ)") or on its own. */
export function iataOf(s?: string): string | undefined {
  if (!s) return undefined;
  const t = s.trim();
  return (/\(([A-Z]{3})\)/.exec(t) ?? /^([A-Z]{3})$/.exec(t))?.[1];
}

/* ---- What to show ---- */

export type LiveTone = "warn" | "danger" | "muted";
export interface LiveView {
  tag?: { text: string; tone: LiveTone };
  /** Terminal, gate, belt: plain pieces joined with dots. */
  facts: string[];
}

const PLAIN: Record<string, string> = { Boarding: "Boarding", GateClosed: "Gate closed", Departed: "In the air", EnRoute: "In the air", Arrived: "Landed" };
const minutesBetween = (a: string, b: string) => (Date.parse(`${a}Z`) - Date.parse(`${b}Z`)) / 60000;
const clock = (t: string) => t.slice(11, 16);
const term = (t: string) => (/^\d+[A-Z]?$/.test(t) ? `T${t}` : `Terminal ${t}`);

/** The compact line for a flight's live status, or undefined when there's nothing to say. */
export function liveView(r: Reservation): LiveView | undefined {
  const l = r.live;
  if (r.type !== "flight" || !l) return undefined;
  const status = l.status ?? "";
  const landed = status === "Arrived" || !!l.belt;
  let tag: LiveView["tag"];
  if (status === "Canceled" || status === "CanceledUncertain") tag = { text: "Cancelled", tone: "danger" };
  else if (status === "Diverted") tag = { text: "Diverted", tone: "danger" };
  else if (l.depAt && r.startDate && r.startTime && minutesBetween(l.depAt, `${r.startDate}T${r.startTime}`) >= 5) tag = { text: `Delayed · ${clock(l.depAt)}`, tone: "warn" };
  else if (status === "Delayed") tag = { text: l.depAt ? `Delayed · ${clock(l.depAt)}` : "Delayed", tone: "warn" };
  else if (PLAIN[status]) tag = { text: PLAIN[status], tone: "muted" };

  const facts = landed
    ? [l.arrTerminal && term(l.arrTerminal), l.belt && `Belt ${l.belt}`]
    : [l.depTerminal && term(l.depTerminal), l.depGate && `Gate ${l.depGate}`];
  const shown = facts.filter((x): x is string => !!x);
  return tag || shown.length ? { tag, facts: shown } : undefined;
}

/* ---- Looking them up ---- */

interface StatusPoint {
  iata?: string;
  scheduled?: string;
  revised?: string;
  terminal?: string;
  gate?: string;
  checkIn?: string;
  belt?: string;
}
type StatusResponse = { off?: boolean; found?: boolean; status?: string; dep?: StatusPoint; arr?: StatusPoint };

const POLL_MS = 15 * 60_000;
const FRESH_MS = 10 * 60_000;
/** Keep checking until this long after the flight is due in. */
const AFTER_ARRIVAL_MS = 2 * 3600_000;
/** Set once the server answers {off: true} (no key); stops polling for the rest of the session. */
let disabled = false;

const arrivalMs = (r: Reservation) => Date.parse(`${r.endDate ?? r.startDate}T${r.endTime ?? "23:59"}`);

function candidates(state: TripState): Reservation[] {
  const today = todayISO();
  const near = new Set([addDays(today, -1), today, addDays(today, 1)]);
  const now = Date.now();
  return state.reservations.filter((r) => r.type === "flight" && !!r.startDate && near.has(r.startDate) && !!flightNumberOf(r) && !(arrivalMs(r) + AFTER_ARRIVAL_MS < now));
}

const signature = (l: NonNullable<Reservation["live"]>) =>
  JSON.stringify(Object.entries(l).filter(([k, v]) => k !== "checkedAt" && v !== undefined).sort(([a], [b]) => a.localeCompare(b)));

async function poll(doc: Y.Doc, state: TripState, tried: Map<string, number>) {
  // Copies of one booking (a traveller each) share a single lookup
  const seen = new Map<string, StatusResponse | null>();
  for (const r of candidates(state)) {
    if (disabled) return;
    const cur = readTrip(doc).reservations.find((x) => x.id === r.id);
    if (!cur) continue;
    const last = Math.max(cur.live?.checkedAt ?? 0, tried.get(cur.id) ?? 0);
    if (Date.now() - last < FRESH_MS) continue;
    tried.set(cur.id, Date.now());

    const number = flightNumberOf(cur)!;
    const from = iataOf(cur.from);
    const key = `${number}|${cur.startDate}|${from ?? ""}`;
    if (!seen.has(key)) {
      const q = new URLSearchParams({ number, date: cur.startDate! });
      if (from) q.set("from", from);
      seen.set(key, await api<StatusResponse>(`/flights/status?${q}`).catch(() => null));
    }
    const res = seen.get(key);
    if (!res) continue;
    if (res.off) {
      disabled = true;
      return;
    }
    if (!res.found) continue;

    const next = Object.fromEntries(
      Object.entries({
        status: res.status,
        depTerminal: res.dep?.terminal,
        depGate: res.dep?.gate,
        arrTerminal: res.arr?.terminal,
        arrGate: res.arr?.gate,
        belt: res.arr?.belt,
        depAt: res.dep?.revised,
        arrAt: res.arr?.revised,
      }).filter(([, v]) => v !== undefined),
    ) as Omit<NonNullable<Reservation["live"]>, "checkedAt">;
    // Only write when something changed (or it's the first look), so the doc isn't churned every 15 minutes
    if (!cur.live || signature(cur.live) !== signature({ ...next, checkedAt: 0 })) {
      saveReservation(doc, { ...cur, live: { ...next, checkedAt: Date.now() } }, AUTO);
    }
  }
}

/**
 * Keeps the flight bookings' live status up to date while the trip is open (signed-in, editable
 * trips only). Polls every 15 minutes while the tab is visible and online, and on coming back to it.
 */
export function useFlightStatus(doc: Y.Doc | null | undefined, state: TripState | null | undefined, enabled: boolean) {
  const latest = useRef(state);
  const ready = !!state;
  useEffect(() => {
    latest.current = state;
  }, [state]);

  useEffect(() => {
    if (!enabled || !doc || disabled) return;
    const tried = new Map<string, number>();
    let busy = false;
    const run = async () => {
      const s = latest.current;
      if (disabled || busy || !s || document.visibilityState !== "visible" || !navigator.onLine) return;
      busy = true;
      try {
        await poll(doc, s, tried);
      } catch {
        /* a failed lookup is retried on the next tick */
      } finally {
        busy = false;
      }
    };
    void run();
    const timer = setInterval(run, POLL_MS);
    const wake = () => void run();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [doc, enabled, ready]);
}
