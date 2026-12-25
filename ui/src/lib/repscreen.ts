// The Repeaters screen: every repeater in reach as a row, FM or DMR, what each is doing now, and
// which one plays. The engine's `RepeaterScan` hears every row inside the capture at once.
import type { RepeaterScan, RepeaterState } from './api';
import { callSay, lengthSay } from './dmr';
import { sinceSay } from './p25';
import { PLAYS, undecoded, type RepeaterPoint } from './repeaters';

/** A repeater's last activity is remembered this long across runs (`repeaters.heard` in state.json). */
export const REMEMBER_MS = 7 * 24 * 3600_000;
/** The memory is rewritten at most this often per repeater while it stays active. */
const REMEMBER_EVERY_MS = 5_000;
/** A channel this close to the capture's edge or its centre spike is not heard well. */
const EDGE_HZ = 30_000;
const DC_HZ = 20_000;

export interface Channel {
  hz: number;
  dmr: boolean;
}

/** The outputs the engine watches: every repeater the radio can play, one channel per frequency. */
export function scanChannels(points: RepeaterPoint[]): Channel[] {
  const out: Channel[] = [];
  for (const p of points) {
    if (undecoded(p) || out.some((c) => c.hz === p.hz)) continue;
    out.push({ hz: p.hz, dmr: p.digital === PLAYS });
  }
  return out;
}

/**
 * Where the capture sits: the centre that hears the most repeaters, DMR ones first, those in reach
 * before those probably too far. `must` (a clicked row) has to be inside. The centre avoids landing
 * on a channel, where the dongle's own spike sits.
 */
export function bestCentre(points: RepeaterPoint[], rate: number, must: number | null = null): number | null {
  const half = rate * 0.45 - EDGE_HZ;
  const chans = scanChannels(points);
  if (!chans.length) return must;
  const worth = (hz: number) => {
    const p = points.find((p) => p.hz === hz)!;
    return (p.digital === PLAYS ? 100 : 1) * (p.reach ? 10 : 1);
  };
  const score = (c: number) => chans.reduce((n, ch) => n + (Math.abs(ch.hz - c) <= half ? worth(ch.hz) : 0), 0);
  let candidates = chans.flatMap((ch) => [ch.hz - half, ch.hz + half, ch.hz + DC_HZ * 2]);
  if (must !== null) candidates = candidates.filter((c) => Math.abs(must - c) <= half);
  if (!candidates.length) return must;
  let best = candidates[0];
  let bestScore = -1;
  for (const c of candidates) {
    const s = score(c);
    if (s > bestScore) [best, bestScore] = [c, s];
  }
  // off any channel's own frequency
  while (chans.some((ch) => Math.abs(ch.hz - best) < DC_HZ)) best += DC_HZ;
  return Math.round(best);
}

/** How far a tuned frequency may be from a repeater's output and still mean that repeater. */
const SAME_HZ = 2_500;

/** The output the radio can play at `hz`, or null when no listed repeater is there. */
export function outputAt(points: RepeaterPoint[], hz: number): number | null {
  let best: number | null = null;
  for (const { hz: at } of scanChannels(points)) if (Math.abs(at - hz) < SAME_HZ && (best === null || Math.abs(at - hz) < Math.abs(best - hz))) best = at;
  return best;
}

/**
 * The frequency the digits take from the scan, or null to leave them. A status can be older than the last
 * thing the page asked for: one that plays nothing, something else than the held row, or something off this band says nothing.
 */
export function scanTuned(playing: number | null, hold: number | null, points: RepeaterPoint[]): number | null {
  if (playing === null || (hold !== null && Math.abs(playing - hold) > 1)) return null;
  return points.some((p) => Math.abs(p.hz - playing) < 1) ? playing : null;
}

export type RowState = 'playing' | 'talking' | 'under' | 'quiet' | 'away';

/** The facts a row shows as a glyph and a number; the sentence stays in `detail` for the sub-line and tooltips. */
export interface RepFacts {
  /** Seconds since the repeater last carried something; null when nothing in `REMEMBER_MS`. */
  lastSecs: number | null;
  /** The DMR call's destination, "Talkgroup 31088" or "Radio 3104321, private"; null without a call. */
  to: string | null;
  /** How long the call has run, "42 s" or "1:05". */
  length: string | null;
  /** Which slots carry a call, and whether that call is encrypted. */
  slots: { call: boolean; encrypted: boolean }[];
}

export interface RepRow {
  p: RepeaterPoint;
  dmr: boolean;
  /** Inside the capture, heard now. */
  heard: boolean;
  held: boolean;
  state: RowState;
  /** The word: "Talking · playing", "On air", "Quiet", "Out of the capture". */
  say: string;
  /** The small line under it. */
  detail: string;
  /** The strongest carrier on the output now, dB above the floor; null when none is detected or the row is out of the capture. */
  snr: number | null;
  facts: RepFacts;
}

/** The call a DMR repeater carries now: the playing slot's, else the first. */
function dmrCall(st: RepeaterState) {
  const slots = st.dmr?.slots ?? [];
  return slots.find((s) => s.call && s.playing)?.call ?? slots.find((s) => s.call)?.call ?? null;
}

/** "last call 6 min ago" from the memory, or how long the memory reaches. */
function lastSay(dmr: boolean, remembered: number | undefined, nowMs: number): string {
  const what = dmr ? 'last call' : 'last heard';
  return remembered === undefined ? `nothing heard in ${Math.round(REMEMBER_MS / 86_400_000)} days` : `${what} ${sinceSay((nowMs - remembered) / 1000)}`;
}

/**
 * `levels`: the strongest detected carrier per output (`liveOutputs` with no squelch), so a carrier under
 * the mark shows as `under` with its level, where the engine's `on_air` (judged against the squelch) says quiet.
 */
/** "40 s", "6 min", "2 h", "3 d": the number beside the clock glyph. */
export function shortAgo(secs: number): string {
  if (secs < 60) return `${Math.round(secs)} s`;
  if (secs < 3600) return `${Math.floor(secs / 60)} min`;
  if (secs < 86_400) return `${Math.floor(secs / 3600)} h`;
  return `${Math.floor(secs / 86_400)} d`;
}

export function repRows(points: RepeaterPoint[], scan: RepeaterScan | null, memory: Record<string, number>, nowMs: number, levels: Map<number, number> = new Map()): RepRow[] {
  // the engine names each channel by the frequency it was given
  const states = new Map<number, RepeaterState>(scan?.channels.map((c) => [Math.round(c.hz), c]));
  return points
    .filter((p) => !undecoded(p))
    .map((p) => {
      const dmr = p.digital === PLAYS;
      const st = states.get(Math.round(p.hz)) ?? null;
      const held = scan?.hold !== null && scan?.hold !== undefined && Math.abs(scan.hold - p.hz) < 1;
      const playing = scan?.playing !== null && scan?.playing !== undefined && Math.abs(scan.playing - p.hz) < 1;
      const remembered = memory[String(p.hz)];
      const lastSecs = remembered === undefined ? null : Math.max(0, (nowMs - remembered) / 1000);
      const slots = (st?.dmr?.slots ?? []).map((s) => ({ call: !!s.call, encrypted: !!s.call?.encrypted }));
      const quietFacts: RepFacts = { lastSecs, to: null, length: null, slots };
      if (!st || !st.heard) {
        return { p, dmr, heard: false, held, state: 'away' as const, say: 'Out of the capture', detail: `click to move there · ${lastSay(dmr, remembered, nowMs)}`, snr: null, facts: quietFacts };
      }
      const snr = levels.get(p.hz) ?? null;
      const call = dmr ? dmrCall(st) : null;
      if (call) {
        const say = call.encrypted ? 'Talking · encrypted, muted' : playing ? 'Talking · playing' : 'Talking';
        const slot = st.dmr!.slots.filter((s) => s.call).length === 2 ? ' · both slots busy' : ` · slot ${call.slot}`;
        const facts: RepFacts = { lastSecs: 0, to: callSay(call), length: lengthSay(call), slots };
        return { p, dmr, heard: true, held, state: playing ? ('playing' as const) : ('talking' as const), say, detail: `${callSay(call)} · ${lengthSay(call)}${slot}`, snr, facts };
      }
      if (!dmr && st.on_air) {
        return { p, dmr, heard: true, held, state: playing ? ('playing' as const) : ('talking' as const), say: playing ? 'On air · playing' : 'On air', detail: playing ? 'a carrier now' : 'a carrier now · click to hear it', snr, facts: { ...quietFacts, lastSecs: 0 } };
      }
      if (!dmr && snr !== null) {
        return { p, dmr, heard: true, held, state: 'under' as const, say: 'Carrier under the mark', detail: `${snr.toFixed(0)} dB, muted · ${lastSay(dmr, remembered, nowMs)}`, snr, facts: quietFacts };
      }
      return { p, dmr, heard: true, held, state: 'quiet' as const, say: playing ? 'Quiet · ready to play' : 'Quiet', detail: lastSay(dmr, remembered, nowMs), snr, facts: quietFacts };
    });
}

/** A level moving less than this moves its bar by under a pixel. */
const SNR_STEP_DB = 0.5;

const agoSay = (secs: number | null) => (secs === null ? null : shortAgo(secs));

/** Both rows look the same on screen. */
function sameRow(a: RepRow, b: RepRow): boolean {
  const [f, g] = [a.facts, b.facts];
  return (
    a.p === b.p &&
    a.heard === b.heard &&
    a.held === b.held &&
    a.state === b.state &&
    a.say === b.say &&
    a.detail === b.detail &&
    (a.snr === null || b.snr === null ? a.snr === b.snr : Math.abs(a.snr - b.snr) < SNR_STEP_DB) &&
    agoSay(f.lastSecs) === agoSay(g.lastSecs) &&
    f.to === g.to &&
    f.length === g.length &&
    f.slots.length === g.slots.length &&
    f.slots.every((s, i) => s.call === g.slots[i].call && s.encrypted === g.slots[i].encrypted)
  );
}

/** `next` with every row that looks as it did in `prev` left as the same object, or `prev` itself when all do, so the page redraws only the rows that changed. */
export function keepRows(prev: RepRow[], next: RepRow[]): RepRow[] {
  const was = new Map(prev.map((r) => [r.p.id, r]));
  const rows = next.map((r) => {
    const old = was.get(r.p.id);
    return old && sameRow(old, r) ? old : r;
  });
  return rows.length === prev.length && rows.every((r, i) => r === prev[i]) ? prev : rows;
}

/** Per output frequency, the wall-clock time it last carried something; `null` when nothing changed. */
export function rememberHeard(memory: Record<string, number>, scan: RepeaterScan | null, nowMs: number): Record<string, number> | null {
  let next: Record<string, number> | null = null;
  for (const c of scan?.channels ?? []) {
    if (c.last_on_secs === null || scan!.now_secs - c.last_on_secs > 2) continue;
    const key = String(c.hz);
    if (nowMs - (memory[key] ?? 0) < REMEMBER_EVERY_MS) continue;
    next ??= { ...memory };
    next[key] = nowMs;
  }
  for (const [key, at] of Object.entries(next ?? memory)) {
    if (nowMs - at > REMEMBER_MS) {
      next ??= { ...memory };
      delete next[key];
    }
  }
  return next;
}

/** The glyph a row wears: its state. Held shows as the "Listening to" card and the map's arc, never a padlock (it read as locked out). */
export const STATE_ICON = { playing: 'speaker', talking: 'zap', under: 'mute', quiet: 'quiet', away: 'arrowRight' } as const;
export const rowIcon = (r: Pick<RepRow, 'state'>): string => STATE_ICON[r.state];
