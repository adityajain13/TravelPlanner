/* Road that several days share is striped in all their colours, on the trip map and in the time-lapse. */

type Pt = [number, number];

/** Pattern image name for a set of colours joined with "|". */
export const stripeId = (colors: string) => `tp-stripe|${colors}`;

/** Makes a pattern's image if the map doesn't have it yet. */
export function addStripes(map: { hasImage(id: string): boolean; addImage(id: string, image: ImageData, o: { pixelRatio: number }): unknown }, id: string) {
  if (!map.hasImage(id)) map.addImage(id, stripeImage(id.split("|").slice(1)), { pixelRatio: 2 });
}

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

/** One piece of road, whichever way it's travelled (to about 10 m; a longitude past 180 is the same place). */
export const segKey = (a: Pt, b: Pt) => {
  const k = (p: Pt) => `${(((p[0] + 540) % 360) - 180).toFixed(4)},${p[1].toFixed(4)}`;
  const x = k(a);
  const y = k(b);
  return x < y ? `${x}|${y}` : `${y}|${x}`;
};
