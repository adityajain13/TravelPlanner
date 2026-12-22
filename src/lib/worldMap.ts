/** Geometry of src/styles/world-loop.svg: Miller projection centred on 11°E, 1600 units for the full 360°. */
export const MAP_W = 1600;
export const MAP_TOP = -509;
export const MAP_H = 785;

const K = MAP_W / (2 * Math.PI);
const rad = (deg: number) => (deg * Math.PI) / 180;

/** A spot on the map in its viewBox units (x 0–1600). */
export function project(lat: number, lng: number): { x: number; y: number } {
  const east = (((lng - 11 + 180) % 360) + 360) % 360; // degrees east of the cut at 169°W
  return { x: K * rad(east), y: -K * 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * rad(lat))) };
}
