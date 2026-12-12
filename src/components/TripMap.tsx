import { useEffect, useRef, useState, type RefObject } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, LngLatLike, MapLayerMouseEvent, MapMouseEvent, MapTouchEvent } from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre 6 runs tile decoding in a separate module worker. Let Vite emit it as an asset and
// point MapLibre at it; otherwise it looks for an unbundled file next to the chunk and fails.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { Layers, Map as MapIcon, Satellite } from "lucide-react";
import { buildStyle as buildKeyedStyle, MAPTILER_KEY, PROTOMAPS_KEY as KEY, type MapMode } from "../lib/mapStyle";
import type { StyleSpecification } from "maplibre-gl";

// PROTOTYPE (proto/trip-focus): local dev without VITE_PROTOMAPS_KEY falls back to OpenFreeMap (keyless)
const KEYLESS = !KEY && import.meta.env.DEV;
const PROTOMAPS_KEY = KEY || (KEYLESS ? "keyless" : undefined);
const buildStyle = (theme: Parameters<typeof buildKeyedStyle>[0], mode: MapMode): StyleSpecification | string =>
  KEYLESS ? `https://tiles.openfreemap.org/styles/${theme === "light" ? "positron" : "dark"}` : buildKeyedStyle(theme, mode);
import type { Theme } from "../lib/theme";
import { drawPin, PIN, type Glyph } from "../lib/pinArt";
import { distanceKm } from "../lib/geocode";
import { setMapView } from "../lib/mapView";

export interface Pin {
  id: string;
  lat: number;
  lng: number;
  color: string;
  label: string;
  name?: string;
  image?: string; // thumbnail URL for the popup
  unsplash?: { name: string; author?: string }; // photographer credit for Unsplash photos
  /** Draw an icon on the pin's head instead of the label text; "waypoint" is a plain dot (navigation point). */
  glyph?: Glyph | "waypoint";
}

export interface Route {
  color: string;
  coords: [number, number][];
  /** solid = road/transit route, dotted = walking, dashed = straight line (unrouted), arc = a booked flight */
  style?: "solid" | "dotted" | "dashed" | "arc";
}

interface Props {
  pins: Pin[];
  routes: Route[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  theme: Theme;
  /** Change this to re-frame the map around the current pins (trip opened, day filter changed). */
  fitKey: string;
  fallbackCenter?: [number, number];
  /** Space taken by the place panel over the map; the selected pin is framed in what's left. */
  inset?: { top: number; bottom: number } | null;
  /** Frame just these pins (a day chip was clicked); a new nonce re-frames even for the same day. */
  frame?: { ids: string[]; nonce: number } | null;
  /** Colour of the selected stop's day: road shared by several days shows in this colour. */
  focusColor?: string;
  /** Open the selected pin's card without moving the map. */
  holdView?: boolean;
  /** Small embedded map (Compare plans): no controls, framed on every pin and route. */
  mini?: boolean;
  /** Frame every pin, not just the core of the trip (one day shown alone with the eye). */
  frameAll?: boolean;
  /** "How far can I walk" areas (shaded rings), drawn under the routes and pins. */
  walkAreas?: { id: string; color: string; ring: [number, number][] }[];
  /** A long press (or right-click) on empty map: lng/lat of the spot and the zoom it was made at. */
  onHold?: (at: [number, number], zoom: number) => void;
  /** Spot a long press picked (shown as a small dot until the card is closed). */
  held?: [number, number] | null;
}

maplibregl.setWorkerUrl(workerUrl);

/**
 * Bounds that frame most of the trip: the ~75% of pins closest to the trip's median point,
 * plus any others not much farther out. A home airport 4,000 km away doesn't shrink Iceland
 * to a speck, but a trip that really is spread out still gets shown whole.
 */
function coreBounds(pins: { lat: number; lng: number }[]): maplibregl.LngLatBounds | null {
  if (!pins.length) return null;
  const med = (xs: number[]) => {
    const a = [...xs].sort((x, y) => x - y);
    return a[Math.floor(a.length / 2)];
  };
  const c = [med(pins.map((p) => p.lng)), med(pins.map((p) => p.lat))];
  const d = (p: { lat: number; lng: number }) => Math.hypot((p.lng - c[0]) * Math.cos((c[1] * Math.PI) / 180), p.lat - c[1]);
  const sorted = [...pins].sort((a, b) => d(a) - d(b));
  const k = Math.max(1, Math.ceil(sorted.length * 0.75));
  const cutoff = d(sorted[k - 1]) * 1.5 + 0.02;
  const b = new maplibregl.LngLatBounds();
  sorted.filter((p, i) => i < k || d(p) <= cutoff).forEach((p) => b.extend([p.lng, p.lat]));
  return b;
}
const FIT = { padding: 64, maxZoom: 14 };
const MINI_FIT = { padding: 30, maxZoom: 15 };

/** Everything: pins plus the routes (a leg from the airport isn't cut off). */
function allBounds(pins: { lat: number; lng: number }[], routes: Route[]): maplibregl.LngLatBounds | null {
  const b = new maplibregl.LngLatBounds();
  let any = false;
  for (const p of pins) (b.extend([p.lng, p.lat]), (any = true));
  for (const r of routes) for (const c of r.coords) (b.extend(c as [number, number]), (any = true));
  return any ? b : null;
}

const readMode = (): MapMode => {
  try {
    return localStorage.getItem("tp-map-mode") === "satellite" && MAPTILER_KEY ? "satellite" : "map";
  } catch {
    return "map";
  }
};

type Latest = {
  pins: Pin[];
  routes: Route[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  focusColor?: string;
  walkAreas?: Props["walkAreas"];
  onHold?: Props["onHold"];
  theme: Theme;
};
type MapRef = RefObject<maplibregl.Map | null>;
type LatestRef = RefObject<Latest>;

export function TripMap({ pins, routes, selectedId, onSelect, theme, fitKey, fallbackCenter, inset, frame, focusColor, holdView, mini, frameAll, walkAreas, onHold, held }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mode, setMode] = useState<MapMode>(readMode);
  const latest = useRef<Latest>({ pins, routes, selectedId, onSelect, focusColor, walkAreas, onHold, theme });
  latest.current = { pins, routes, selectedId, onSelect, focusColor, walkAreas, onHold, theme };
  const firstStyle = useRef(true);
  const popup = useRef<maplibregl.Popup | null>(null);
  const centered = useRef<{ id: string; insetKnown: boolean } | null>(null);

  useMapInstance({ container, mapRef, latest, theme, mode, mini, fallbackCenter });
  useMapStyle({ mapRef, firstStyle, theme, mode });
  useMapData({ mapRef, latest, pins, routes, selectedId, focusColor, walkAreas });
  useMapFraming({ mapRef, latest, pins, routes, fitKey, frame, inset, mini, frameAll });
  useSelectionPopup({ mapRef, popup, centered, pins, selectedId, inset, holdView });
  useHeldMarker({ mapRef, held: mini ? null : held ?? null });

  if (!PROTOMAPS_KEY) {
    return (
      <div className="grid h-full place-items-center bg-surface-2 p-8 text-center text-sm text-muted">
        <div className="max-w-xs space-y-2">
          <MapIcon className="mx-auto size-6" />
          <p>
            Add <code className="text-fg">VITE_PROTOMAPS_KEY</code> to <code className="text-fg">.env</code> to load the
            map.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full">
      <div ref={container} className="h-full w-full" />
      {MAPTILER_KEY && !mini && <ModeToggle mode={mode} onMode={setMode} />}
    </div>
  );
}

function ModeToggle({ mode, onMode }: { mode: MapMode; onMode: (m: MapMode) => void }) {
  // Two equal halves with one accent thumb that slides under the chosen one
  return (
    <div role="radiogroup" aria-label="Map style" className="absolute top-3 right-3 grid grid-cols-2 overflow-hidden rounded-full border border-line bg-surface/90 p-0.5 text-xs shadow-lg backdrop-blur">
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-full bg-accent transition-[translate] duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)]"
        style={{ translate: mode === "satellite" ? "100% 0" : "0 0" }}
      />
      <ModeButton active={mode === "map"} onClick={() => onMode("map")} icon={<Layers className="size-3.5" />}>
        Map
      </ModeButton>
      <ModeButton active={mode === "satellite"} onClick={() => onMode("satellite")} icon={<Satellite className="size-3.5" />}>
        Satellite
      </ModeButton>
    </div>
  );
}

/** Creates the map once (and tears it down on unmount), with its load, click and resize wiring. */
function useMapInstance({
  container,
  mapRef,
  latest,
  theme,
  mode,
  mini,
  fallbackCenter,
}: Pick<Props, "theme" | "mini" | "fallbackCenter"> & { container: RefObject<HTMLDivElement | null>; mapRef: MapRef; latest: LatestRef; mode: MapMode }) {
  useEffect(() => {
    if (!container.current || !PROTOMAPS_KEY) return;
    const bounds = () => (mini ? allBounds(latest.current.pins, latest.current.routes) : coreBounds(latest.current.pins));
    const fit = mini ? MINI_FIT : FIT;
    const start = bounds();
    const map = new maplibregl.Map({
      container: container.current,
      style: buildStyle(theme, mode),
      ...(start
        ? { bounds: start, fitBoundsOptions: fit }
        : { center: (fallbackCenter ?? [139.69, 35.68]) as LngLatLike, zoom: fallbackCenter ? 6 : 2 }),
      attributionControl: { compact: true },
      fadeDuration: 0,
      maxPitch: 70,
      ...(mini ? { dragRotate: false, pitchWithRotate: false, cooperativeGestures: false } : {}),
    });
    // Compass: tap to face north again (and flatten a tilted map)
    if (!mini) map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), "bottom-right");
    // 3D terrain on/off, stacked under the compass (remembered per device)
    let terrainOn = !mini && readTerrain();
    const terrainButton = mini
      ? null
      : new TerrainControl(terrainOn, () => {
          terrainOn = !terrainOn;
          writeTerrain(terrainOn);
          applyTerrain(map, terrainOn, latest.current.theme);
          terrainButton?.set(terrainOn);
          if (terrainOn && map.getPitch() < 20) map.easeTo({ pitch: 60, duration: 600 });
          if (!terrainOn) map.easeTo({ pitch: 0, duration: 600 });
        });
    if (terrainButton) map.addControl(terrainButton, "bottom-right");
    // Where am I: one position, asked for on tap, never stored (sits above the terrain button)
    if (!mini) map.addControl(new LocateControl(map), "bottom-right");
    // Long press (or right-click) on the map picks a spot for the place card
    const unhold = mini ? () => undefined : wireHold(map, latest);
    // Pins may have arrived (or the panel sized itself) while the map was loading: frame them now
    // The compact credits open expanded on wide maps; fold them into the (i) button once they've
    // been filled in (pressing it again shows them, as MapLibre's own toggle does)
    map.once("idle", () => {
      const attrib = container.current?.querySelector(".maplibregl-ctrl-attrib.maplibregl-compact-show");
      attrib?.querySelector<HTMLButtonElement>(".maplibregl-ctrl-attrib-button")?.click();
    });
    // What the map shows, for "Add a place" searches nearest the view (not for the mini maps)
    const report = () => {
      const c = map.getCenter();
      const b = map.getBounds();
      setMapView({ center: [c.lng, c.lat], zoom: map.getZoom(), radiusKm: distanceKm([c.lng, c.lat], [b.getEast(), b.getNorth()]) });
    };
    map.once("load", () => {
      map.resize();

      const b = bounds();
      if (b && !latest.current.selectedId) map.fitBounds(b, { ...fit, duration: 0 });
      if (!mini) report();
    });
    if (!mini) map.on("moveend", report);
    onMissingImage(map);
    map.on("style.load", () => {
      addOverlay(map);
      pushData(map, latest.current);
      if (!mini) applyTerrain(map, terrainOn, latest.current.theme); // a theme switch rebuilds the style
    });
    map.on("click", "trip-pins", (e: MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.id as string | undefined;
      if (id) latest.current.onSelect(id);
    });
    map.on("mouseenter", "trip-pins", () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", "trip-pins", () => (map.getCanvas().style.cursor = ""));
    mapRef.current = map;
    // The container changes size when the itinerary is hidden/shown: keep the canvas filling it
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(container.current);
    return () => {
      ro.disconnect();
      unhold();
      map.remove();
      if (!mini) setMapView(null); // leaving the trip: the next one searches near its own centre until its map reports
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Theme / satellite switch: restyles the map and remembers the satellite choice. */
function useMapStyle({ mapRef, firstStyle, theme, mode }: { mapRef: MapRef; firstStyle: RefObject<boolean>; theme: Theme; mode: MapMode }) {
  useEffect(() => {
    if (firstStyle.current) {
      firstStyle.current = false;
      return;
    }
    mapRef.current?.setStyle(buildStyle(theme, mode), { diff: false });
    try {
      localStorage.setItem("tp-map-mode", mode);
    } catch {
      /* ignore */
    }
  }, [theme, mode]);
}

/** Pushes pins and routes into the map's sources whenever they change. */
function useMapData({ mapRef, latest, pins, routes, selectedId, focusColor, walkAreas }: Pick<Props, "pins" | "routes" | "selectedId" | "focusColor" | "walkAreas"> & { mapRef: MapRef; latest: LatestRef }) {
  useEffect(() => {
    const map = mapRef.current;
    if (map?.isStyleLoaded()) pushData(map, latest.current);
  }, [pins, routes, selectedId, focusColor, walkAreas]);
}

/** Framing: the mini map's fit, re-framing on fitKey, and framing one day's pins. */
function useMapFraming({ mapRef, latest, pins, routes, fitKey, frame, inset, mini, frameAll }: Pick<Props, "pins" | "routes" | "fitKey" | "frame" | "inset" | "mini" | "frameAll"> & { mapRef: MapRef; latest: LatestRef }) {
  // Mini: keep everything in frame as routes come in or stops change
  const miniKey = mini ? `${pins.map((p) => p.id).join()}|${routes.reduce((n, r) => n + r.coords.length, 0)}` : "";
  useEffect(() => {
    const map = mapRef.current;
    const b = mini && allBounds(pins, routes);
    if (map && b) map.fitBounds(b, { ...MINI_FIT, duration: 300 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [miniKey]);

  // Re-frame
  useEffect(() => {
    const map = mapRef.current;
    if (!map || pins.length === 0 || mini) return;
    if (pins.length === 1) {
      map.easeTo({ center: [pins[0].lng, pins[0].lat], zoom: Math.max(map.getZoom(), 13) });
      return;
    }
    map.fitBounds((frameAll ? allBounds(pins, []) : coreBounds(pins))!, { ...FIT, duration: 600 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, pins.length > 0]);

  // Frame one day's pins (most of them, same rule as the whole trip)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !frame) return;
    const sel = latest.current.pins.filter((p) => frame.ids.includes(p.id));
    if (!sel.length) return;
    const bottom = (inset?.bottom ?? 0) + 64;
    if (sel.length === 1) {
      map.easeTo({ center: [sel[0].lng, sel[0].lat], zoom: Math.max(map.getZoom(), 13), duration: 600, padding: { top: 64, left: 64, right: 64, bottom } });
      return;
    }
    map.fitBounds(coreBounds(sel)!, { padding: { top: 64, left: 64, right: 64, bottom }, maxZoom: FIT.maxZoom, duration: 700 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame?.nonce]);
}

/** Follows the selection: frames the selected pin and shows its photo card (or the panel takes over). */
function useSelectionPopup({
  mapRef,
  popup,
  centered,
  pins,
  selectedId,
  inset,
  holdView,
}: Pick<Props, "pins" | "selectedId" | "inset" | "holdView"> & {
  mapRef: MapRef;
  popup: RefObject<maplibregl.Popup | null>;
  centered: RefObject<{ id: string; insetKnown: boolean } | null>;
}) {
  useEffect(() => {
    const map = mapRef.current;
    const p = pins.find((x) => x.id === selectedId);
    popup.current?.remove();
    popup.current = null;
    if (map && !p && !inset) map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    if (!p) centered.current = null;
    if (!map || !p) return;
    // Frame a pin once when it's selected (and once more if the panel's size wasn't known yet).
    // Shrinking or expanding the place panel afterwards leaves the map where it is.
    const insetKnown = !inset || inset.bottom > 0;
    if (holdView) centered.current = { id: p.id, insetKnown: true };
    else if (!(centered.current?.id === p.id && centered.current.insetKnown)) {
      const pad = { top: (inset?.top ?? 0) + 40, bottom: (inset?.bottom ?? 0) + 40, left: 40, right: 40 };
      map.easeTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 14), duration: 500, padding: pad });
      centered.current = { id: p.id, insetKnown };
    }
    // The place panel replaces the little photo popup
    if (p.name && !inset) {
      popup.current = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: [0, -44], maxWidth: "220px", className: "tp-popup-wrap" })
        .setLngLat([p.lng, p.lat])
        .setDOMContent(popupElement(p))
        .addTo(map);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, pins.find((x) => x.id === selectedId)?.image, inset ? Math.round(inset.top / 80) * 80 + Math.round(inset.bottom / 80) * 80 * 1000 : -1]);
}

/** The photo card shown above a selected pin: image, name, and the Unsplash credit when there is one. */
function popupElement(p: Pin): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "tp-popup";
  if (p.image) {
    const img = document.createElement("img");
    img.src = p.image;
    img.referrerPolicy = /googleapis\.com\//.test(p.image) ? "strict-origin-when-cross-origin" : "no-referrer";
    img.alt = "";
    img.onerror = () => img.remove();
    el.append(img);
  }
  const t = document.createElement("p");
  t.textContent = p.name ?? ""; // textContent: names come from user/OSM data
  el.append(t);
  if (p.image && p.unsplash) {
    // Unsplash attribution: "Photo by <name> on Unsplash", both linked (textContent keeps it safe)
    const c = document.createElement("small");
    const link = (href: string | undefined, text: string) => {
      const a = document.createElement("a");
      a.href = href ?? "https://unsplash.com/";
      a.target = "_blank";
      a.rel = "noreferrer";
      a.textContent = text;
      return a;
    };
    c.append("Photo by ", link(p.unsplash.author, p.unsplash.name), " on ", link("https://unsplash.com/?utm_source=travelplanner&utm_medium=referral", "Unsplash"));
    c.style.cssText = "display:block;font-size:10px;opacity:.7;margin-top:2px";
    el.append(c);
  }
  return el;
}

/** A small accent dot where a long press picked a spot; it stays until the place card closes. */
function useHeldMarker({ mapRef, held }: { mapRef: MapRef; held: [number, number] | null }) {
  const marker = useRef<maplibregl.Marker | null>(null);
  const key = held ? held.join() : "";
  useEffect(() => {
    marker.current?.remove();
    marker.current = null;
    const map = mapRef.current;
    if (!map || !held) return;
    const el = document.createElement("div");
    el.style.cssText =
      "width:14px;height:14px;border-radius:50%;background:var(--accent);border:2px solid #fff;box-shadow:0 0 0 1px rgb(0 0 0 / .35);pointer-events:none";
    marker.current = new maplibregl.Marker({ element: el }).setLngLat(held).addTo(map);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(
    () => () => {
      marker.current?.remove();
    },
    [],
  );
}

const HOLD_MS = 550;

/**
 * A long press (one finger, or a mouse button held) or a right-click on the map passes the spot to
 * onHold. A press that moves, zooms, rotates or tilts the map is a gesture, not a hold, and a hold
 * that starts on a trip pin is left to the pin. The click that ends a mouse hold is swallowed.
 * Returns the function that removes the container listener.
 */
function wireHold(map: maplibregl.Map, latest: LatestRef): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let press: { x: number; y: number; lng: number; lat: number; slop: number } | null = null;
  let fired = false; // a hold fired during this press
  let swallow = false; // the click that follows a mouse hold
  let swallowTimer: ReturnType<typeof setTimeout> | undefined;
  let lastFire = 0;

  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    press = null;
  };
  const fire = (x: number, y: number, lng: number, lat: number): boolean => {
    cancel();
    if (Date.now() - lastFire < 600) return false; // a touch long press can also send a contextmenu
    if (map.getLayer("trip-pins") && map.queryRenderedFeatures([x, y], { layers: ["trip-pins"] }).length) return false;
    lastFire = Date.now();
    latest.current.onHold?.([lng, lat], map.getZoom());
    navigator.vibrate?.(15);
    return true;
  };
  const begin = (x: number, y: number, lng: number, lat: number, slop: number) => {
    fired = false;
    press = { x, y, lng, lat, slop };
    timer = setTimeout(() => {
      const p = press;
      timer = undefined;
      press = null;
      if (p && fire(p.x, p.y, p.lng, p.lat)) fired = true;
    }, HOLD_MS);
  };
  const release = () => {
    cancel();
    if (!fired) return;
    fired = false;
    swallow = true;
    clearTimeout(swallowTimer);
    swallowTimer = setTimeout(() => (swallow = false), 300);
  };
  const moved = (e: MapMouseEvent | MapTouchEvent) => {
    if (press && Math.hypot(e.point.x - press.x, e.point.y - press.y) > press.slop) cancel();
  };

  map.on("mousedown", (e: MapMouseEvent) => {
    if (e.originalEvent.button !== 0) return cancel();
    begin(e.point.x, e.point.y, e.lngLat.lng, e.lngLat.lat, 6);
  });
  map.on("mousemove", moved);
  map.on("mouseup", release);
  map.on("touchstart", (e: MapTouchEvent) => {
    if (e.originalEvent.touches.length !== 1) return cancel(); // a second finger is a pinch
    begin(e.point.x, e.point.y, e.lngLat.lng, e.lngLat.lat, 10);
  });
  map.on("touchmove", moved);
  map.on("touchend", release);
  map.on("touchcancel", release);
  map.on("contextmenu", (e: MapMouseEvent) => {
    fire(e.point.x, e.point.y, e.lngLat.lng, e.lngLat.lat);
  });
  map.on("dragstart", cancel);
  map.on("zoomstart", cancel);
  map.on("rotatestart", cancel);
  map.on("pitchstart", cancel);

  // Capture phase on the container: the click never reaches MapLibre (or anything under it)
  const container = map.getContainer();
  const eat = (e: MouseEvent) => {
    if (!swallow) return;
    swallow = false;
    e.stopPropagation();
  };
  container.addEventListener("click", eat, true);
  return () => {
    cancel();
    clearTimeout(swallowTimer);
    container.removeEventListener("click", eat, true);
  };
}

const readTerrain = (): boolean => {
  try {
    return localStorage.getItem("tp-terrain") === "1";
  } catch {
    return false;
  }
};
const writeTerrain = (on: boolean) => {
  try {
    localStorage.setItem("tp-terrain", on ? "1" : "0");
  } catch {
    /* ignore */
  }
};

const DEM_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

/** Terrain on: the elevation source, hillshade under the labels and setTerrain. Off: both removed (the source stays). */
function applyTerrain(map: maplibregl.Map, on: boolean, theme: Theme) {
  if (!on) {
    map.setTerrain(null);
    if (map.getLayer("terrain-hillshade")) map.removeLayer("terrain-hillshade");
    return;
  }
  if (!map.getSource("dem"))
    map.addSource("dem", {
      type: "raster-dem",
      tiles: [DEM_TILES],
      encoding: "terrarium",
      tileSize: 256,
      maxzoom: 15,
      attribution: "Terrain: Mapzen / AWS Open Data",
    });
  if (!map.getLayer("terrain-hillshade")) {
    const firstSymbol = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    const dark = theme !== "light";
    map.addLayer(
      {
        id: "terrain-hillshade",
        type: "hillshade",
        source: "dem",
        paint: {
          "hillshade-exaggeration": 0.35,
          "hillshade-shadow-color": dark ? "#070908" : "#cfcec6", // a shade darker than the background
          "hillshade-highlight-color": dark ? "#2a322d" : "#ffffff",
        },
      },
      firstSymbol,
    );
  }
  map.setTerrain({ source: "dem", exaggeration: 1.4 });
}

/**
 * "Show where I am". Privacy by design: the browser's own permission prompt, one position per tap
 * (no tracking), kept only in this map's memory to draw the dot, never saved or sent anywhere.
 */
class LocateControl implements maplibregl.IControl {
  private marker: maplibregl.Marker | null = null;
  private toast: HTMLDivElement | null = null;
  private button: HTMLButtonElement | null = null;
  constructor(private readonly map: maplibregl.Map) {}
  onAdd(): HTMLElement {
    const group = document.createElement("div");
    group.className = "maplibregl-ctrl maplibregl-ctrl-group";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tp-locate-btn";
    button.title = "Show where I am (your location isn't saved)";
    button.setAttribute("aria-label", "Show where I am");
    button.append(locateIcon());
    button.addEventListener("click", () => this.locate());
    group.append(button);
    this.button = button;
    return group;
  }
  onRemove(): void {
    this.marker?.remove();
    this.toast?.remove();
    this.marker = this.toast = this.button = null;
  }
  private say(text: string) {
    this.toast?.remove();
    const t = document.createElement("div");
    t.className = "tp-map-toast";
    t.setAttribute("role", "status");
    t.textContent = text;
    this.map.getContainer().append(t);
    this.toast = t;
    setTimeout(() => t.remove(), 4500);
  }
  private locate() {
    if (!navigator.geolocation) return this.say("This browser can't share its location.");
    this.button?.classList.add("tp-locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.button?.classList.remove("tp-locating");
        const at: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        if (!this.marker) {
          const dot = document.createElement("div");
          dot.className = "tp-me-dot";
          dot.title = "You (when you tapped)";
          this.marker = new maplibregl.Marker({ element: dot }).setLngLat(at).addTo(this.map);
        } else this.marker.setLngLat(at);
        this.map.flyTo({ center: at, zoom: Math.max(this.map.getZoom(), 15), duration: 900 });
      },
      (err) => {
        this.button?.classList.remove("tp-locating");
        this.say(
          err.code === err.PERMISSION_DENIED
            ? "Location is blocked for this site. Allow it in your browser's (or the app's) site settings, then tap again."
            : err.code === err.TIMEOUT
              ? "Couldn't get a fix in time. Try again, ideally with a clear view of the sky."
              : "Your location isn't available right now (location may be off on the phone).",
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  }
}

/** The lucide "locate-fixed" icon (ISC licence), built as SVG DOM. */
function locateIcon(): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ width: "18", height: "18", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }))
    svg.setAttribute(k, v);
  for (const [x1, y1, x2, y2] of [[2, 12, 5, 12], [19, 12, 22, 12], [12, 2, 12, 5], [12, 19, 12, 22]]) {
    const l = document.createElementNS(NS, "line");
    l.setAttribute("x1", String(x1));
    l.setAttribute("y1", String(y1));
    l.setAttribute("x2", String(x2));
    l.setAttribute("y2", String(y2));
    svg.append(l);
  }
  for (const r of ["7", "3"]) {
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("cx", "12");
    c.setAttribute("cy", "12");
    c.setAttribute("r", r);
    svg.append(c);
  }
  return svg;
}

/** The mountain button under the compass; its svg takes the accent colour while terrain is on. */
class TerrainControl implements maplibregl.IControl {
  private button: HTMLButtonElement | null = null;
  private on: boolean;
  private readonly onClick: () => void;
  constructor(on: boolean, onClick: () => void) {
    this.on = on;
    this.onClick = onClick;
  }
  onAdd(): HTMLElement {
    const group = document.createElement("div");
    group.className = "maplibregl-ctrl maplibregl-ctrl-group";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tp-terrain-btn";
    button.title = "3D terrain";
    button.setAttribute("aria-label", "3D terrain");
    button.append(mountainIcon());
    button.addEventListener("click", this.onClick);
    group.append(button);
    this.button = button;
    this.set(this.on);
    return group;
  }
  onRemove(): void {
    this.button = null;
  }
  set(on: boolean) {
    this.on = on;
    this.button?.classList.toggle("tp-terrain-on", on);
    this.button?.setAttribute("aria-pressed", String(on));
  }
}

/** The lucide "mountain" icon (ISC licence), built as SVG DOM. */
function mountainIcon(): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ width: "18", height: "18", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }))
    svg.setAttribute(k, v);
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", "m8 3 4 8 5-5 5 15H2L8 3z");
  svg.append(path);
  return svg;
}

function ModeButton(props: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button
      onClick={props.onClick}
      role="radio"
      aria-checked={props.active}
      className={`relative flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 transition-colors duration-300 ${props.active ? "text-on-accent" : "text-muted hover:text-fg"}`}
    >
      {props.icon}
      {props.children}
    </button>
  );
}

function addOverlay(map: maplibregl.Map) {
  if (map.getSource("trip-pins")) return;
  map.addSource("trip-routes", { type: "geojson", data: empty() });
  map.addSource("trip-pins", { type: "geojson", data: empty() });
  // Walking areas first, so they sit under the routes (added before trip-routes-solid) and pins
  map.addSource("walk-areas", { type: "geojson", data: empty() });
  map.addLayer({ id: "walk-areas-fill", type: "fill", source: "walk-areas", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.1 } });
  map.addLayer({ id: "walk-areas-line", type: "line", source: "walk-areas", paint: { "line-color": ["get", "color"], "line-opacity": 0.55, "line-width": 1.5, "line-dasharray": [2, 2] } });
  const routeLayer = (style: string, paint: Record<string, unknown>) =>
    map.addLayer({
      id: `trip-routes-${style}`,
      type: "line",
      source: "trip-routes",
      filter: ["==", ["get", "style"], style],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ["get", "color"], "line-opacity": 0.85, ...paint },
    } as maplibregl.LineLayerSpecification);
  routeLayer("solid", { "line-width": 3.5 });
  routeLayer("dotted", { "line-width": 3, "line-dasharray": [0.1, 2] });
  routeLayer("dashed", { "line-width": 2, "line-opacity": 0.6, "line-dasharray": [1.5, 1.5] });
  routeLayer("arc", { "line-width": 2, "line-opacity": 0.75, "line-dasharray": [2, 2] });
  // Stretches several days share: striped in all their colours (pattern images made in pushData)
  map.addLayer({
    id: "trip-routes-shared",
    type: "line",
    source: "trip-routes",
    filter: ["==", ["get", "style"], "shared"],
    layout: { "line-cap": "butt", "line-join": "round" },
    paint: { "line-pattern": ["get", "pattern"], "line-width": 4, "line-opacity": 0.95 },
  } as maplibregl.LineLayerSpecification);
  // Each pin is one image with its number (or plane) drawn in, made on first use. With the number
  // as separate text, MapLibre draws all text above all icons, so numbers of pins underneath
  // showed through the pin on top.
  map.addLayer({
    id: "trip-pins",
    type: "symbol",
    source: "trip-pins",
    layout: {
      "icon-image": ["concat", "tp-pin|", ["get", "color"], "|", ["get", "label"], "|", ["get", "glyph"]],
      "icon-anchor": "bottom",
      "icon-offset": [0, PIN.h - PIN.tipY], // the tip, not the shadow under it, sits on the spot
      "icon-size": ["case", ["get", "selected"], 1.2, 0.95],
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "symbol-sort-key": ["case", ["get", "selected"], 2, 1],
    },
  });
}

/** Builds "tp-pin|<color>|<label>|<glyph>" images on demand. */
function onMissingImage(map: maplibregl.Map) {
  map.on("styleimagemissing", (e: { id: string }) => {
    if (!e.id.startsWith("tp-pin|") || map.hasImage(e.id)) return;
    const [, color, label, glyph] = e.id.split("|");
    map.addImage(e.id, pinImage(color, label, glyph), { pixelRatio: 3 });
  });
}

// Drawn at 3x so the enlarged selected pin stays sharp on retina screens
const pinImage = (color: string, label: string, glyph: string) => drawPin(color, label, glyph, 3);

/** Stripes of each colour in turn, for line-pattern (repeats along the line). */
function stripeImage(colors: string[]) {
  const seg = 14; // px per colour at 2x
  const c = document.createElement("canvas");
  c.width = seg * colors.length;
  c.height = 8;
  const g = c.getContext("2d")!;
  colors.forEach((col, i) => ((g.fillStyle = col), g.fillRect(i * seg, 0, seg, 8)));
  return g.getImageData(0, 0, c.width, c.height);
}

const segKey = (a: [number, number], b: [number, number]) => {
  const k = (p: [number, number]) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`;
  const x = k(a);
  const y = k(b);
  return x < y ? `${x}|${y}` : `${y}|${x}`;
};

/**
 * Splits routes where days overlap. Segments (rounded to ~10 m, either direction) used by routes
 * of different colours become "shared" runs, striped in those colours, or drawn in the selected
 * day's colour when it's one of them. Each shared run is drawn once.
 */
function splitShared(routes: Route[], focusColor?: string) {
  const users = new Map<string, Set<string>>();
  const roads = routes.filter((r) => r.coords.length > 1 && (r.style === "solid" || r.style === "dotted"));
  for (const r of roads)
    for (let i = 1; i < r.coords.length; i++) {
      const k = segKey(r.coords[i - 1], r.coords[i]);
      (users.get(k) ?? users.set(k, new Set()).get(k)!).add(r.color);
    }
  const out: { coords: [number, number][]; color: string; style: string; pattern?: string }[] = [];
  const drawnShared = new Set<string>();
  for (const r of routes) {
    if (r.coords.length < 2) continue;
    if (!roads.includes(r)) {
      out.push({ coords: r.coords, color: r.color, style: r.style ?? "dashed" });
      continue;
    }
    let run: [number, number][] = [r.coords[0]];
    let runSet = "";
    const flush = () => {
      if (run.length < 2) return;
      const colors = runSet.split("|");
      if (colors.length < 2) out.push({ coords: run, color: r.color, style: r.style! });
      else if (focusColor && colors.includes(focusColor)) out.push({ coords: run, color: focusColor, style: "solid" });
      else out.push({ coords: run, color: r.color, style: "shared", pattern: `tp-stripe|${runSet}` });
    };
    for (let i = 1; i < r.coords.length; i++) {
      const k = segKey(r.coords[i - 1], r.coords[i]);
      const set = [...(users.get(k) ?? [r.color])].sort().join("|");
      const shared = set.includes("|");
      // A shared stretch another route already drew: leave a gap in this one
      const skip = shared && drawnShared.has(k);
      const key = skip ? "skip" : set;
      if (key !== runSet) {
        if (runSet !== "skip") flush();
        run = [r.coords[i - 1]];
        runSet = key;
      }
      run.push(r.coords[i]);
      if (shared) drawnShared.add(k);
    }
    if (runSet !== "skip") flush();
  }
  return out;
}

function pushData(map: maplibregl.Map, d: Pick<Props, "pins" | "routes" | "selectedId" | "focusColor" | "walkAreas">) {
  const pinSrc = map.getSource("trip-pins") as GeoJSONSource | undefined;
  const routeSrc = map.getSource("trip-routes") as GeoJSONSource | undefined;
  const walkSrc = map.getSource("walk-areas") as GeoJSONSource | undefined;
  if (!pinSrc || !routeSrc) return;
  walkSrc?.setData({
    type: "FeatureCollection",
    features: (d.walkAreas ?? []).map((a) => ({ type: "Feature", geometry: { type: "Polygon", coordinates: [a.ring] }, properties: { color: a.color } })),
  });
  // Make each pin's image before the data needs it (styleimagemissing alone left them blank)
  for (const p of d.pins) {
    const id = `tp-pin|${p.color}|${p.glyph ? "" : p.label}|${p.glyph ?? ""}`;
    if (!map.hasImage(id)) map.addImage(id, pinImage(p.color, p.glyph ? "" : p.label, p.glyph ?? ""), { pixelRatio: 3 });
  }
  pinSrc.setData({
    type: "FeatureCollection",
    features: d.pins.map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lng, p.lat] },
      properties: { id: p.id, color: p.color, label: p.glyph ? "" : p.label, glyph: p.glyph ?? "", selected: p.id === d.selectedId },
    })),
  });
  const parts = splitShared(d.routes, d.focusColor);
  for (const p of parts)
    if (p.pattern && !map.hasImage(p.pattern)) map.addImage(p.pattern, stripeImage(p.pattern.split("|").slice(1)), { pixelRatio: 2 });
  routeSrc.setData({
    type: "FeatureCollection",
    features: parts.map((p) => ({
      type: "Feature",
      geometry: { type: "LineString", coordinates: p.coords },
      properties: { color: p.color, style: p.style, pattern: p.pattern ?? "" },
    })),
  });
}

const empty = (): FeatureCollection => ({ type: "FeatureCollection", features: [] });
