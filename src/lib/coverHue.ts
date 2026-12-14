
const SIZE = 32;
const BINS = 36; // 10 degrees each
const LOAD_TIMEOUT = 8000;

/** RGB (0–1) to HSV: hue in degrees, saturation and value 0–1. */
function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

/** The dominant colour of the photo: the heaviest hue bin and its two neighbours, averaged on the circle. */
function dominantHue(img: HTMLImageElement): number | null {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, SIZE, SIZE);
  // A tainted canvas (the image has no CORS headers) throws here: the caller treats that as no colour
  const { data } = ctx.getImageData(0, 0, SIZE, SIZE);

  const pixels: { bin: number; h: number; w: number }[] = [];
  const weight = new Array<number>(BINS).fill(0);
  for (let i = 0; i < data.length; i += 4) {
    const [h, s, v] = rgbToHsv(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
    if (s < 0.25 || v < 0.2 || v > 0.97) continue;
    const w = s * v;
    const bin = Math.floor(h / 10) % BINS;
    pixels.push({ bin, h, w });
    weight[bin] += w;
  }
  if (!pixels.length) return null; // grey or near-black / white photo

  let best = 0;
  for (let b = 1; b < BINS; b++) if (weight[b] > weight[best]) best = b;
  const near = new Set([(best + BINS - 1) % BINS, best, (best + 1) % BINS]);

  // Circular mean, so a red that straddles 350°/0° averages to 0° and not 180°
  let x = 0;
  let y = 0;
  for (const p of pixels) {
    if (!near.has(p.bin)) continue;
    const rad = (p.h * Math.PI) / 180;
    x += p.w * Math.cos(rad);
    y += p.w * Math.sin(rad);
  }
  const mean = (Math.atan2(y, x) * 180) / Math.PI;
  return Math.round((mean + 360) % 360) % 360;
}

/**
 * Hue (0–359) of a cover photo, or null when it has no usable colour or can't be read.
 * Needs the image to be same-origin or served with CORS headers.
 */
export function readHue(src: string): Promise<number | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => done(null), LOAD_TIMEOUT);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        done(dominantHue(img));
      } catch {
        done(null);
      }
    };
    img.onerror = () => done(null);
    img.src = src;
  });
}
