// The sea floor of the Ships and Airplanes maps: a picture of the water in a few shades by depth, to lay under the land.
// `depth.png` holds the whole world and is in the app, so this works offline; `ui/scripts/depth.py` writes it. A picture
// covers the same frame as the hills' (`seaFrame`), so a moving ship keeps it.
import { keepNewest } from './radio';
import { hillsFor } from './ground';
import { edgesOf, fromKm, type Box, type Frame } from './terrain';

/** Metres at which each shade starts, and codes per band: the twins of `BANDS` and `STEPS` in `depth.py`. */
export const BANDS = [0, 60, 1000, 2500, 4500, 6000, 7500];
export const STEPS = 10;
/** Shown from a view this far from its middle to the top, km: closer in the shades are only blobs (owner, 2026-12-25). */
export const FLOOR_HALF_KM = 250;

/** Codes for the whole world, north first from 180° W. 0 is no sea; else `STEPS` codes to each band, from 1. */
export interface Depths {
  w: number;
  h: number;
  codes: Uint8Array;
}

/** RGBA of a `w` × `h` picture of the frame. Clear where there is no sea. `colours` has one for each band. */
export function seaPixels(d: Depths, f: Frame, w: number, h: number, colours: string[]): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  const shades = colours.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  const kmX = (2 * f.halfWKm) / w;
  const kmY = (2 * f.halfHKm) / h;
  // the column to the left of each pixel in the world, and how far past its middle
  const left = new Int32Array(w);
  const right = new Int32Array(w);
  const over = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const g = ((fromKm(f.site, (x + 0.5) * kmX - f.halfWKm, 0)[0] + 180) / 360) * d.w - 0.5;
    const i = Math.floor(g);
    over[x] = g - i;
    left[x] = ((i % d.w) + d.w) % d.w;
    right[x] = (left[x] + 1) % d.w;
  }
  let above = new Float32Array(w);
  let row = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    const g = ((90 - fromKm(f.site, 0, (y + 0.5) * kmY - f.halfHKm)[1]) / 180) * d.h - 0.5;
    const j = Math.floor(g);
    const ty = g - j;
    const r0 = Math.max(0, Math.min(d.h - 1, j)) * d.w;
    const r1 = Math.max(0, Math.min(d.h - 1, j + 1)) * d.w;
    for (let x = 0; x < w; x++) {
      // between the four nearest depths, of those that are sea
      const tx = over[x];
      const a = d.codes[r0 + left[x]];
      const b = d.codes[r0 + right[x]];
      const c = d.codes[r1 + left[x]];
      const e = d.codes[r1 + right[x]];
      const ka = a && (1 - tx) * (1 - ty);
      const kb = b && tx * (1 - ty);
      const kc = c && (1 - tx) * ty;
      const ke = e && tx * ty;
      const k = ka + kb + kc + ke;
      const v = k ? (a * ka + b * kb + c * kc + e * ke) / k : 0;
      row[x] = v;
      if (!v) continue;
      // one pixel at a band's edge is a mix of the two, else the edge is a staircase
      const slope = Math.abs(v - ((x && row[x - 1]) || v)) + Math.abs(v - ((y && above[x]) || v)) || 1e-6;
      // the edge lies between two codes
      const at = (v - 0.5) / STEPS;
      const edge = Math.max(1, Math.min(shades.length - 1, Math.round(at)));
      const t = Math.max(0, Math.min(1, ((at - edge) * STEPS) / slope + 0.5));
      const [lo, hi] = [shades[edge - 1], shades[edge]];
      const o = (y * w + x) * 4;
      for (let n = 0; n < 3; n++) out[o + n] = lo[n] + (hi[n] - lo[n]) * t;
      out[o + 3] = 255;
    }
    [above, row] = [row, above];
  }
  return out;
}

const context = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d', { willReadFrequently: true })!;
};

/** The hills' frame, wider if the view goes past it: a turned map at its widest shows more than their largest picture. */
export function seaFrame(b: Box): Frame {
  let { frame } = hillsFor(b);
  const past = (e: Box) => b.north > e.north || b.south < e.south || b.west < e.west || b.east > e.east;
  for (let i = 0; i < 2 && past(edgesOf(frame)); i++) frame = { ...frame, halfWKm: frame.halfWKm * 1.5, halfHKm: frame.halfHKm * 1.5 };
  return frame;
}

let depths: Promise<Depths> | undefined;
/** The world's depths, read once. As a data URL like the hills: a picture from the app's own address was never tried on a
 * canvas in the desktop window, which may refuse to give its pixels back. */
async function readDepths(): Promise<Depths> {
  const i = new Image();
  i.src = (await import('./depth.png?inline')).default;
  await i.decode();
  const [w, h] = [i.naturalWidth, i.naturalHeight];
  const g = context(w, h);
  g.drawImage(i, 0, 0);
  const px = g.getImageData(0, 0, w, h).data;
  const codes = new Uint8Array(w * h);
  for (let k = 0; k < codes.length; k++) codes[k] = px[k * 4];
  return { w, h, codes };
}

const HEIGHT_PX = 800;
const KEPT = 8;
const memory = new Map<string, string>();
const keyOf = ({ site, halfHKm }: Frame, colours: string[]) => [site.lat, site.lon, halfHKm, ...colours].join(' ');

/** The picture if it is in memory. */
export function seaNow(f: Frame, colours: string[]): string | null {
  const key = keyOf(f, colours);
  const url = memory.get(key);
  if (url) keepNewest(memory, key, url, KEPT);
  return url ?? null;
}
export async function loadSea(f: Frame, colours: string[]): Promise<string | null> {
  const d = await (depths ??= readDepths()).catch(() => null);
  if (!d) {
    // read again with the next picture
    depths = undefined;
    return null;
  }
  const w = Math.round((HEIGHT_PX * f.halfWKm) / f.halfHKm);
  const g = context(w, HEIGHT_PX);
  g.putImageData(new ImageData(seaPixels(d, f, w, HEIGHT_PX, colours), w, HEIGHT_PX), 0, 0);
  const url = g.canvas.toDataURL('image/png');
  keepNewest(memory, keyOf(f, colours), url, KEPT);
  return url;
}
