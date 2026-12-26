/** Inside the Android app the WebView exposes window.AtlasAndroid; on the web it's absent and all of this does nothing. */
interface AtlasAndroid {
  setWidgetData(json: string): void;
  setReminders(json: string): void;
  /** What was shared into the app / photographed from the widget, once: JSON {type:"image", dataUrl, name, mime} | {type:"text", text} | "" */
  takeShared(): string;
  /** Saving a file from the page, in pieces: begin, add (base64) until done, then share it or put it in the gallery. Newer apps only. */
  beginFile?(name: string, mime: string): boolean;
  addToFile?(base64: string): boolean;
  shareFile?(): void;
  saveFile?(): boolean;
}

declare global {
  interface Window {
    AtlasAndroid?: AtlasAndroid;
    /** Native back button: true when the page handled it (closed a dialog). */
    __atlasBack?: () => boolean;
    /** Native asks the open trip to start an action: "receipt" | "expense" | "shared". Returns false when no trip page is listening. */
    __atlasNative?: (action: string) => boolean;
  }
}

export const native = () => window.AtlasAndroid;
export const isNativeApp = () => !!window.AtlasAndroid;

/**
 * The app's launcher icon loads the trip its widgets show. Opening the app should land on the trips page, so a
 * fresh start on a bare trip address goes home instead. Widget buttons (?native=…) and reminders
 * (?from=reminder) still open the trip, as do reloads and anything after the first page.
 * Runs before the router reads the address.
 */
export function openAtHome(base: string) {
  const url = new URL(location.href);
  const from = url.searchParams.has("from");
  if (from) {
    url.searchParams.delete("from");
    history.replaceState(history.state, "", url);
  }
  if (!isNativeApp()) return;
  // sessionStorage lives as long as the app's web view, so no mark means the app was just started
  let fresh = false;
  try {
    fresh = !sessionStorage.getItem("tp-started");
    sessionStorage.setItem("tp-started", "1");
  } catch {
    /* no storage: leave the address alone */
  }
  if (!fresh || from || url.search) return;
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (nav && nav.type !== "navigate") return;
  if (url.pathname.startsWith(`${base}trip/`)) history.replaceState(null, "", base);
}

export interface WidgetEntry {
  id: string;
  kind: "stop" | "booking";
  number?: string;
  name: string;
  sub?: string;
  start?: string;
  end?: string;
  lat?: number;
  lng?: number;
  placeId?: string;
}

export interface WidgetCard {
  id: string;
  name: string;
  owner: string;
  currency: string;
  balance: number;
  loaded: number;
  spent: number;
}

export interface WidgetData {
  v: 1;
  tripId: string;
  title: string;
  url: string;
  date: string;
  currency: string;
  updatedAt: number;
  today: WidgetEntry[];
  tomorrow: WidgetEntry[];
  cards: WidgetCard[];
}

export interface Reminder {
  id: string;
  at: number;
  title: string;
  body: string;
  url: string;
}

export type Shared = { type: "image"; dataUrl: string; name: string; mime: string } | { type: "text"; text: string };

export function pushWidgetData(d: WidgetData) {
  try {
    native()?.setWidgetData(JSON.stringify(d));
  } catch {
    /* ignore */
  }
}

export function pushReminders(r: Reminder[]) {
  try {
    native()?.setReminders(JSON.stringify(r));
  } catch {
    /* ignore */
  }
}

export function takeShared(): Shared | null {
  try {
    const s = native()?.takeShared();
    return s ? (JSON.parse(s) as Shared) : null;
  } catch {
    return null;
  }
}

export async function sharedFile(s: Extract<Shared, { type: "image" }>): Promise<File> {
  const blob = await (await fetch(s.dataUrl)).blob();
  return new File([blob], s.name || "receipt.jpg", { type: s.mime || blob.type || "image/jpeg" });
}

/** Whether this app can take a file from the page (web views can't download or share one themselves). */
export const canKeepFiles = () => !!native()?.beginFile;

const PIECE = 768 * 1024; // a multiple of 3, so the pieces' base64 joins up
let handed: File | null = null;
/** Gives the app a file, for shareKept and saveKept. */
export async function handOver(file: File): Promise<boolean> {
  const app = native();
  if (!app?.beginFile || !app.addToFile) return false;
  if (handed === file) return true;
  if (!app.beginFile(file.name, file.type)) return false;
  for (let i = 0; i < file.size; i += PIECE) {
    const url = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file.slice(i, i + PIECE));
    });
    if (!app.addToFile(url.slice(url.indexOf(",") + 1))) return false;
  }
  handed = file;
  return true;
}
export const shareKept = () => native()?.shareFile?.();
export const saveKept = () => !!native()?.saveFile?.();
