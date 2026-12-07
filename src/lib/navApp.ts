import { useEffect, useState } from "react";
import type { TravelMode } from "./routing";

/*
 * Which app opens when you tap Directions. Per device, like travel mode: it's about this phone.
 * "ask" shows a small picker each time; the default is "ask" on touch screens, Google Maps elsewhere.
 */
export type NavApp = "ask" | "google" | "waze" | "apple";
export const NAV_APPS: NavApp[] = ["ask", "google", "waze", "apple"];

const KEY = "tp-nav-app";
const EVENT = "tp-nav-app";

/** Google's travelmode names for each of our modes. */
export const GMAPS_MODE: Record<TravelMode, string> = { drive: "driving", walk: "walking", bike: "bicycling", transit: "transit" };

/** iPhone, iPad and Mac: only these offer Apple Maps. */
export const isApple = () => typeof navigator !== "undefined" && /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);

const defaultNavApp = (): NavApp => (typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches ? "ask" : "google");

function read(): NavApp {
  try {
    const v = localStorage.getItem(KEY);
    if (v && (NAV_APPS as string[]).includes(v)) return v as NavApp;
  } catch {
    /* private mode: fall through to the default */
  }
  return defaultNavApp();
}

export function useNavApp(): [NavApp, (app: NavApp) => void] {
  const [app, setApp] = useState(read);
  useEffect(() => {
    const sync = () => setApp(read());
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => (window.removeEventListener(EVENT, sync), window.removeEventListener("storage", sync));
  }, []);
  const set = (next: NavApp) => {
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* private mode: this visit only */
    }
    setApp(next);
    window.dispatchEvent(new Event(EVENT));
  };
  return [app, set];
}

export interface NavTarget {
  /** Destination [lat, lng] */
  to: [number, number];
  /** Start [lat, lng], when the directions go from a stop */
  from?: [number, number];
  mode?: TravelMode;
  placeId?: string;
}

/** The directions link for one app. Waze navigates from where you are and only drives, so from and mode are ignored. */
export function navUrl(app: Exclude<NavApp, "ask">, t: NavTarget): string {
  const [lat, lng] = t.to;
  if (app === "waze") return `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;
  if (app === "apple") {
    const dirflg = t.mode === "drive" ? "d" : t.mode === "walk" ? "w" : t.mode === "transit" ? "r" : "";
    return `https://maps.apple.com/?daddr=${lat},${lng}${t.from ? `&saddr=${t.from[0]},${t.from[1]}` : ""}${dirflg ? `&dirflg=${dirflg}` : ""}`;
  }
  return `https://www.google.com/maps/dir/?api=1${t.from ? `&origin=${t.from[0]},${t.from[1]}` : ""}&destination=${lat},${lng}${t.placeId ? `&destination_place_id=${t.placeId}` : ""}${t.mode ? `&travelmode=${GMAPS_MODE[t.mode]}` : ""}`;
}
