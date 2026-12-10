/** Inside the Android app the WebView exposes window.AtlasAndroid; on the web it's absent and all of this does nothing. */
interface AtlasAndroid {
  setWidgetData(json: string): void;
  setReminders(json: string): void;
  /** What was shared into the app / photographed from the widget, once: JSON {type:"image", dataUrl, name, mime} | {type:"text", text} | "" */
  takeShared(): string;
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
