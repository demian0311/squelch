// Rain radar for the local maps: NOAA's picture drawn again in one colour and three strengths, so it stays behind what the
// map is about. Pictures stand on the same grid as the hills (`lib/ground.ts`). Issue "Maps: live weather over the ground,
// with a toggle" (#126), owner picked option 1, 2026-12-25.
import * as api from './api';
import { keepNewest } from './radio';
import { edgesOf, type Frame } from './terrain';

/** The radar's strengths, weakest first: from this many dBZ, and how much of the map it covers. Under the first is noise,
 * insects and drizzle that dries on the way down. */
export const STRENGTHS = [
  { from: 10, word: 'light', opacity: 0.34 },
  { from: 25, word: 'moderate', opacity: 0.58 },
  { from: 35, word: 'heavy', opacity: 0.8 },
];
/** a new picture is asked for after this */
export const FRESH_MS = 5 * 60_000;
/** with no newer one, a picture is shown this long */
export const KEEP_MS = 20 * 60_000;

/** The radar measures squares of about a kilometre. Drawn larger than this they are blocks that say nothing about the place
 * under them, so a closer map has no rain. CSS px. */
const LARGEST_CELL_PX = 10;
export const tooClose = (kmPerPx: number): boolean => 1 / kmPerPx > LARGEST_CELL_PX;

/** What the map says about its rain. */
export type RainSay = { state: 'loading' | 'away' } | { state: 'rain' | 'dry'; at: number };

const LOWEST_DBZ = -27;
/** NOAA's colour for each dBZ from `LOWEST_DBZ` up, read off its legend picture 2026-12-25. */
const NOAA = [
  '8e837a 908670 928968 938c5e 959056 999559 9f9c63 a5a26d aba976 b0b080 b6b78a bcbd93 c3c49d c9cba7 d0d2b1 cdcfb4 c6cab4 bfc3b4 b9beb4 b2b7b4',
  'acb2b4 a6acb4 a1a7b4 9ba2b4 969cb5 8d95b3 838eb0 7987ae 707fab 6578a8 5e72a7 586da5 5269a3 4b64a1 455f9f 4669a5 4c79af 5188b8 5798c2 5ca8cc',
  '5cb3c9 59babf 57c3b7 55cbad 53d3a5 48d68e 3bd672 2dd655 20d639 12d61c 0dcb13 0dbb12 0cac11 0b9c10 0b8c0f 0a820e 0a7a0d 09710b 09690a 096009',
  '2b7008 5c8a05 8ea504 bfbf02 f0da00 fcdb06 f8d20f f3c818 efbf22 ebb52b edb327 f1b21e f5b215 f9b10b feb103 f20202 df0506 cc0809 ba0c0c a70f10',
  'a40e0e a70a0b aa0708 ad0404 b00101 fbebfe f5d0fe efb4fd ea98fd e47cfc e774fc ec74fd f274fd f774fe fd75ff a000f6 9000ee 7f00e5 6e00dd 5e00d4',
].flatMap((l) => l.split(' ').map((h) => parseInt(h, 16)));

/** The dBZ of one of NOAA's colours: the nearest on its scale, which it steps through more finely than whole dBZ. */
export function dbzOf(r: number, g: number, b: number): number {
  let best = Infinity;
  let at = 0;
  NOAA.forEach((c, i) => {
    const d = ((c >> 16) - r) ** 2 + (((c >> 8) & 255) - g) ** 2 + ((c & 255) - b) ** 2;
    if (d < best) [best, at] = [d, i];
  });
  return LOWEST_DBZ + at;
}

/** Radar pictures of one area (RGBA) as one, in `colour`: the stronger wins where two overlap. `wet` is whether any is left. */
export function paint(pictures: Uint8ClampedArray[], colour: string): { px: Uint8ClampedArray<ArrayBuffer>; wet: boolean } {
  const px = new Uint8ClampedArray(pictures[0].length);
  const n = parseInt(colour.slice(1), 16);
  const alpha = new Map<number, number>();
  let wet = false;
  for (const p of pictures)
    for (let i = 0; i < p.length; i += 4) {
      if (p[i + 3] < 128) continue;
      const c = (p[i] << 16) | (p[i + 1] << 8) | p[i + 2];
      let a = alpha.get(c);
      if (a === undefined) {
        const z = dbzOf(p[i], p[i + 1], p[i + 2]);
        a = Math.round(255 * (Math.max(0, ...STRENGTHS.filter((s) => z >= s.from).map((s) => s.opacity))));
        alpha.set(c, a);
      }
      if (a <= px[i + 3]) continue;
      px[i] = n >> 16;
      px[i + 1] = (n >> 8) & 255;
      px[i + 2] = n & 255;
      px[i + 3] = a;
      wet = true;
    }
  return { px, wet };
}

export interface RainPicture {
  /** a PNG data URL; null when there is none to draw */
  url: string | null;
  say: RainSay;
  /** when it came, by this computer's clock */
  got: number;
}

const memory = new Map<string, RainPicture>();
const PICTURES = 6;
const keyOf = (f: Frame, colour: string) => `${f.site.lat} ${f.site.lon} ${f.halfHKm} ${colour}`;

/** The area's rain if it was fetched lately. */
export function rainNow(f: Frame, colour: string, now = Date.now()): RainPicture | null {
  const p = memory.get(keyOf(f, colour));
  return p && now - p.got < KEEP_MS ? p : null;
}

async function pixels(url: string): Promise<ImageData> {
  const i = new Image();
  i.src = url;
  await i.decode();
  const c = document.createElement('canvas');
  c.width = i.width;
  c.height = i.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(i, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}

/** Fetches the area's rain; null when it cannot be had. */
export async function loadRain(f: Frame, colour: string): Promise<RainPicture | null> {
  const b = edgesOf(f);
  try {
    const r = await api.rain(b.west, b.south, b.east, b.north);
    if (!r) return null;
    let out: RainPicture = { url: null, say: { state: 'away' }, got: Date.now() };
    if (r.pictures.length && r.at) {
      const all = await Promise.all(r.pictures.map(pixels));
      const { px, wet } = paint(all.map((d) => d.data), colour);
      const c = document.createElement('canvas');
      c.width = all[0].width;
      c.height = all[0].height;
      c.getContext('2d')!.putImageData(new ImageData(px, c.width, c.height), 0, 0);
      out = { url: wet ? c.toDataURL('image/png') : null, say: { state: wet ? 'rain' : 'dry', at: Date.parse(r.at) }, got: Date.now() };
    }
    keepNewest(memory, keyOf(f, colour), out, PICTURES);
    return out;
  } catch {
    return null;
  }
}
