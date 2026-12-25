// The ham bands' board: the FM simplex channels (radio to radio, no repeater) and the user's own bookmarks as tiles.
// It is not in `BOARDS`: there a band's board is also its channel plan, and on these bands the plan is the repeaters.
// Channels: ARRL band plan (https://www.arrl.org/band-plan) for the simplex ranges, SERA's frequency plans
// (https://www.sera.org, 144, 222 and 440 MHz) for the channels in them, both read 2026-12-25. Where a wider SERA range
// runs into ARRL's repeater inputs, ARRL's range wins; ARRL names no 70 cm range, only 446.0 and 445-447 as shared.

import type { Mode } from './api';
import type { Board, BoardChannel, Strip } from './board';

export interface BoardBookmark {
  mhz: number;
  name: string;
  mode?: Mode | null;
}

const hzOf = (m: number) => Math.round(m * 1e6);
/** Channel frequencies from `lo` to `hi` MHz, `step` kHz apart. */
const every = (lo: number, hi: number, step: number) => Array.from({ length: Math.round((hi - lo) / (step / 1000)) + 1 }, (_, i) => hzOf(lo) + i * step * 1000);

interface Plan {
  title: string;
  /** One strip per whole MHz, so a tile needs only the decimals. */
  strips: { name: string; hz: number[] }[];
  calling: number;
  reachHz: number;
}
const PLANS: Record<string, Plan> = {
  '2m': { title: 'Channels', strips: [{ name: '146 MHz', hz: every(146.4, 146.58, 15) }, { name: '147 MHz', hz: every(147.42, 147.57, 15) }], calling: hzOf(146.52), reachHz: 7_500 },
  '125': { title: 'Channels', strips: [{ name: '223 MHz', hz: every(223.4, 223.52, 20) }], calling: hzOf(223.5), reachHz: 10_000 },
  '70cm': { title: 'Channels', strips: [{ name: '445 MHz', hz: every(445.9125, 445.9875, 12.5) }, { name: '446 MHz', hz: every(446, 446.175, 12.5) }], calling: hzOf(446), reachHz: 6_250 },
};
export const HAM_BOARD_IDS = Object.keys(PLANS);

/** The most one capture holds with room at both ends. */
const SIDE_MAX_HZ = 2_000_000;
/** Air shown around a bookmark with no neighbours. */
const LONE_HZ = 100_000;

const decimals = (hz: number) => (hz / 1e6).toFixed(4).replace(/^\d+/, '').replace(/0$/, '');
const inFull = (hz: number) => (hz / 1e6).toFixed(4).replace(/0$/, '');

/** The board of a ham band with `mine`, the user's bookmarks on it; undefined on a band without one. */
export function hamBoard(bandId: string | undefined, mine: BoardBookmark[]): Board | undefined {
  const plan = bandId ? PLANS[bandId] : undefined;
  if (!plan) return undefined;
  const channels: BoardChannel[] = plan.strips.flatMap((s) =>
    s.hz.map((hz) => ({
      key: decimals(hz),
      hz,
      name: `${inFull(hz)} simplex`,
      ...(hz === plan.calling ? { word: 'Calling', use: 'National simplex calling: people call here, then move to another channel.' } : { use: 'Simplex: people talking radio to radio, no repeater.' }),
    })),
  );
  const strips: Strip[] = plan.strips.map((s) => ({ name: s.name, note: 'simplex', keys: s.hz.map(decimals) }));
  const sides: [number, number][] = [[channels[0].hz, channels.at(-1)!.hz]];

  const yours: string[] = [];
  for (const b of [...mine].sort((x, y) => x.mhz - y.mhz)) {
    const hz = hzOf(b.mhz);
    const known = channels.find((c) => Math.abs(c.hz - hz) <= Math.min(plan.reachHz, 2_500));
    if (known) {
      // a bookmarked channel wears the user's name on its own tile
      if (b.name) known.word = b.name;
      continue;
    }
    channels.push({ key: inFull(hz), hz, word: b.name, name: b.name, use: 'Your bookmark.', ...(b.mode ? { mode: b.mode } : {}) });
    yours.push(inFull(hz));
    const side = sides.find(([lo, hi]) => Math.max(hi, hz) - Math.min(lo, hz) <= SIDE_MAX_HZ);
    if (side) [side[0], side[1]] = [Math.min(side[0], hz), Math.max(side[1], hz)];
    else sides.push([hz - LONE_HZ, hz + LONE_HZ]);
  }
  if (yours.length) strips.unshift({ name: 'Your bookmarks', keys: yours });
  return { id: bandId!, title: plan.title, strips, channels, sides, reachHz: plan.reachHz, hint: 'Click a channel to tune it.' };
}
