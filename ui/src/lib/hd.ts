// HD Radio: which program a station's chip selects, and laying out the traffic map.
import type { Hd, HdImage, Rds } from './api';

/** Next state of a station's HD chip: off → HD1 → HD2 … → off. */
export function nextHd(current: number | null, programs: number[]): number | null {
  const list = programs.length ? programs : [0];
  if (current === null) return list[0];
  const later = list.filter((p) => p > current);
  return later.length ? later[0] : null;
}

export const hdLabel = (program: number) => `HD${program + 1}`;

/** Traffic tiles placed on their 3×3 grid, row-major; a missing tile is null. */
export function trafficGrid(images: HdImage[]): (string | null)[] | null {
  const tiles = images.filter((i) => i.kind === 'traffic' && i.row >= 1 && i.row <= 3 && i.col >= 1 && i.col <= 3);
  if (!tiles.length) return null;
  const grid: (string | null)[] = Array(9).fill(null);
  for (const t of tiles) grid[(t.row - 1) * 3 + t.col - 1] = t.data_url;
  return grid;
}

/** What the panel says about the decoder. `chosen`: the listener picked a program, so digital audio plays. */
export function hdState(hd: { error: string | null; synced: boolean; digital: boolean }, chosen: boolean): string {
  if (hd.error) return hd.error;
  if (!hd.synced) return 'Looking for the digital signal…';
  if (!chosen) return hd.digital ? 'Digital audio available — pick a program to switch' : 'Locked on';
  if (!hd.digital) return 'Locked on — digital audio starts in a moment';
  return 'Playing digital audio';
}

/** The tuned station's now-playing lines: HD's tagged song first, then RDS's (RT+ title and artist, else its text).
 *  `song` null means nothing is playing that the station named, and the card shows only what else it has. */
export function nowLines(hd: Hd | null, rds: Rds | null): { song: string | null; who: string | null; note: string | null } {
  if (hd?.title) return { song: hd.title, who: [hd.artist, hd.album].filter(Boolean).join(' · ') || null, note: hd.message ?? hd.error };
  if (rds?.title && rds.artist) return { song: rds.title, who: rds.artist, note: hd?.error ?? hd?.message ?? null };
  if (rds?.radiotext) return { song: rds.radiotext, who: hd?.slogan ?? null, note: hd?.error ?? hd?.message ?? null };
  return { song: null, who: hd?.name ? [hd.name, hd.slogan].filter(Boolean).join(' · ') : null, note: hd?.error ?? hd?.message ?? null };
}
