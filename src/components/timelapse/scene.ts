import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { Feature, FeatureCollection } from "geojson";
import { buildStyle, PROTOMAPS_KEY } from "../../lib/mapStyle";
import { addStripes, stripeId } from "../../lib/stripes";
import { roadsOf, type Stretch } from "./roads";
import type { LapseStop, StopType } from "./route";
import { TILE_ZOOM, unwrap } from "./shots";

/* What the replay looks like, on screen (LapseMap) and in a saved video (video.ts). */

maplibregl.setWorkerUrl(workerUrl);

/** How long the replay rests on a stop: a moment for a konbini, time to look for a sight. */
export const restMs = (s: LapseStop | undefined) => (s?.type === "sight" ? 1600 : s?.type === "bed" || s?.type === "flight" ? 900 : 500);
/** A name stays up a little into the next ride. */
export const TAG_MS = 800;

/* ---- The replay's own tiles: all fetched before it starts, then handed to the map from memory ---- */

const store = new Map<string, ArrayBuffer>();
let template: Promise<string | null> | undefined;
/** The basemap's tile address. Asked once; a failure is asked again next time. */
const tileUrl = () =>
  (template ??= fetch(`https://api.protomaps.com/tiles/v4.json?key=${PROTOMAPS_KEY ?? ""}`)
    .then((r) => r.json() as Promise<{ tiles?: string[] }>)
    .then((j) => j.tiles?.[0] ?? null)
    .catch(() => ((template = undefined), null)));

export async function tile(id: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const had = store.get(id);
  if (had) return had;
  const url = await tileUrl();
  if (!url) return new ArrayBuffer(0);
  const [z, x, y] = id.split("/");
  const r = await fetch(url.replace("{z}", z).replace("{x}", x).replace("{y}", y), { signal });
  // No tile there (open sea) is an answer too
  const data = r.status === 204 || r.status === 404 ? new ArrayBuffer(0) : r.ok ? await r.arrayBuffer() : null;
  if (!data) throw new Error(`Tile ${r.status}`);
  store.set(id, data);
  return data;
}
maplibregl.addProtocol("lapse", async ({ url }) => ({ data: (await tile(url.replace("lapse://", ""))).slice(0) }));

export function lapseStyle(theme: Parameters<typeof buildStyle>[0]): maplibregl.StyleSpecification {
  const style = buildStyle(theme, "map");
  const base = style.sources.protomaps as maplibregl.VectorSourceSpecification;
  return { ...style, sources: { ...style.sources, protomaps: { type: "vector", tiles: ["lapse://{z}/{x}/{y}"], maxzoom: TILE_ZOOM, attribution: base.attribution } } };
}

/* ---- What's drawn ---- */

export const NOTHING: FeatureCollection = { type: "FeatureCollection", features: [] };
export const wayOf = (stops: LapseStop[], i: number): [number, number][] => unwrap([[stops[i - 1].lng, stops[i - 1].lat], ...stops[i].path, [stops[i].lng, stops[i].lat]]);
export const wayTo = (stops: LapseStop[], i: number): Feature => ({ type: "Feature", properties: { kind: "way", color: stops[i].color, guess: stops[i].guess }, geometry: { type: "LineString", coordinates: wayOf(stops, i) } });

/** The first `n` stops as pins, with the ways between them: `roads`, and straight guesses as they are. */
function drawn(stops: LapseStop[], n: number, roads: Stretch[]): FeatureCollection {
  const features: Feature[] = roads.map(({ coords, colors }) => ({
    type: "Feature",
    properties: colors.includes("|") ? { kind: "shared", pattern: stripeId(colors) } : { kind: "way", color: colors, guess: false },
    geometry: { type: "LineString", coordinates: coords },
  }));
  for (let i = 0; i < n; i++) {
    const s = stops[i];
    if (i && s.guess) features.push(wayTo(stops, i));
    for (const d of s.dots) features.push({ type: "Feature", properties: { kind: "dot", color: d.color }, geometry: { type: "Point", coordinates: [d.lng, d.lat] } });
    features.push({ type: "Feature", properties: { kind: "pin", color: s.color, size: (s.type === "sight" ? 7 : 4.5) + (i === n - 1 ? 3 : 0), order: s.type === "sight" ? i + 1000 : i }, geometry: { type: "Point", coordinates: [s.lng, s.lat] } });
  }
  return { type: "FeatureCollection", features };
}

/** The replay's roads for `showStops`, prepared once per set of stops. */
export const roadsFor = (stops: LapseStop[]) => roadsOf(stops.map((s, i) => (i && !s.guess ? { coords: wayOf(stops, i), color: s.color } : null)));
/** Puts the first `n` stops on the map. */
export function showStops(map: maplibregl.Map, stops: LapseStop[], n: number, roads: ReturnType<typeof roadsOf>) {
  const now = roads(n);
  for (const r of now) if (r.colors.includes("|")) addStripes(map, stripeId(r.colors));
  (map.getSource("lapse") as maplibregl.GeoJSONSource).setData(drawn(stops, n, now));
}

/** The way being travelled, uncovered as far as `p` (0 to 1). */
export const uncover = (map: maplibregl.Map, color: string, p: number) =>
  map.setPaintProperty("lapse-live", "line-gradient", p >= 1 ? ["interpolate", ["linear"], ["line-progress"], 0, color, 1, color] : ["step", ["line-progress"], color, Math.max(1e-6, p), "rgba(0,0,0,0)"]);
/** Lays down the way to stop `i`, out of sight; null clears it. */
export function layWay(map: maplibregl.Map, way: Feature | null) {
  map.setPaintProperty("lapse-live", "line-gradient", undefined);
  map.setPaintProperty("lapse-live", "line-color", "rgba(0,0,0,0)");
  (map.getSource("lapse-live") as maplibregl.GeoJSONSource).setData(way ? { type: "FeatureCollection", features: [way] } : NOTHING);
}

export function addLayers(map: maplibregl.Map, dark: boolean) {
  const kind = (k: string): maplibregl.FilterSpecification => ["==", ["get", "kind"], k];
  const round: maplibregl.LineLayerSpecification["layout"] = { "line-cap": "round", "line-join": "round" };
  map.addSource("lapse", { type: "geojson", data: NOTHING });
  // The way being travelled is drawn whole and uncovered along its length, which keeps up with every frame
  map.addSource("lapse-live", { type: "geojson", data: NOTHING, lineMetrics: true });
  map.addLayer({ id: "lapse-dots", type: "circle", source: "lapse", filter: kind("dot"), paint: { "circle-color": ["get", "color"], "circle-radius": 3, "circle-opacity": 0.5 } });
  map.addLayer({ id: "lapse-way", type: "line", source: "lapse", filter: kind("way"), layout: round, paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": ["case", ["get", "guess"], 0.4, 0.75] } });
  // Road more than one day has been on by now: candy-striped in their colours, as on the trip map
  map.addLayer({ id: "lapse-shared", type: "line", source: "lapse", filter: kind("shared"), layout: { "line-cap": "butt", "line-join": "round" }, paint: { "line-pattern": ["get", "pattern"], "line-width": 4, "line-opacity": 0.95 } });
  map.addLayer({ id: "lapse-live", type: "line", source: "lapse-live", layout: round, paint: { "line-width": 3.5, "line-color": "rgba(0,0,0,0)" } });
  map.addLayer({
    id: "lapse-pins",
    type: "circle",
    source: "lapse",
    filter: kind("pin"),
    layout: { "circle-sort-key": ["get", "order"] },
    paint: { "circle-color": ["get", "color"], "circle-radius": ["get", "size"], "circle-stroke-color": dark ? "#0b0f0d" : "#ffffff", "circle-stroke-width": 2.5 },
  });
}

export const ICONS: Record<StopType, string> = {
  sight: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  food: "M7 3v7a2.5 2.5 0 0 1-5 0V3M4.5 12.5V21M17 21v-7h-3V7c0-2.5 1.5-4 3-4z",
  shop: "M5 8h14l1 13H4zM8.5 8V6.5a3.5 3.5 0 0 1 7 0V8",
  bed: "M3 19v-13M3 16h18v3M21 16v-3a3 3 0 0 0-3-3h-8v6M6.5 12.5h.01",
  flight: "M10.5 9V4.5a1.5 1.5 0 0 1 3 0V9l7.5 5v2l-7.5-2.3V18l2 1.5V21L12 20l-3.5 1v-1.5l2-1.5v-4.3L3 16v-2z",
  transit: "M6 4h12v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM6 11h12M9 14h.01M15 14h.01M8.5 17L6.5 21M15.5 17l2 4",
};

/** Fetches tiles into memory, ten at a time; one that fails twice is left out. */
export async function loadTiles(ids: string[], signal: AbortSignal, onProgress: (share: number) => void) {
  let done = 0;
  const queue = [...ids];
  const one = async (id: string) => {
    for (let tries = 0; tries < 2 && !signal.aborted; tries++)
      try {
        return void (await tile(id, signal));
      } catch {
        /* once more, then without it */
      }
  };
  await Promise.all(
    Array.from({ length: 10 }, async () => {
      for (let id = queue.shift(); id && !signal.aborted; id = queue.shift()) {
        await one(id);
        done++;
        if (!signal.aborted) onProgress(done / ids.length);
      }
    }),
  );
}
