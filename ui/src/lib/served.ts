// The page with its radio on another computer (`squelch serve`, src-tauri/src/serve): in a browser, or in the app through `ask`. Commands are POSTs,
// rows and status come back on one pull at a time, and what another page changes comes with them; the sound has a stream
// of its own (sound.ts).
// Volume, pause, recordings played back, links and the layout stay here; everything else is the radio's.
import { invoke } from '@tauri-apps/api/core';
import { ask, away, inApp, radioOlder } from './away';
import { decodeFeed, guarded, type FeedRow } from './feed';
import type { Mode, Playing, Status } from './api';
import { Speaker, type SoundNow } from './sound';

/** The values every page follows. `band` null: whichever holds the frequency. */
export interface Shared {
  tune?: { center: number; tuned: number };
  mode?: Mode;
  gain?: number | null;
  squelch?: number | null;
  ppm?: number;
  picks?: { hold: number | null; skip: number[] };
  band?: string | null;
  airListen?: unknown;
  repHold?: number | null;
  hd?: { ch: number; program: number | null };
  /** The band's view when that view steers the radio, else null. */
  view?: string | null;
}

/** What the radio says about itself and who is there. */
export interface RadioInfo {
  name: string;
  listeners: string[];
  /** The page that runs what tunes by itself. */
  lead: string | null;
  tuned: { by: string; viewer: string; at_ms: number } | null;
  plan: { name: string; mhz: number; mode: Mode; action: string; start_ms: number; end_ms: number; back: boolean; recording: boolean } | null;
  recording: boolean;
  wake_error: string | null;
}

export interface Link {
  viewer: string;
  radio: RadioInfo | null;
  /** When the radio last answered, ms, while it does not answer. */
  lostAt: number | null;
  /** The browser keeps the page quiet until it is clicked. */
  needsClick: boolean;
  /** How far behind the radio the sound is, seconds to one decimal; 0 while there is none. */
  behind: number;
  /** The link is late enough that the sound may break. */
  weak: boolean;
  /** The radio lacks something this app asks for, so some screens stay empty. */
  older: boolean;
  notice: string | null;
}

interface Extra {
  shared?: Shared;
  events?: { name: string; payload: unknown }[];
  radio?: RadioInfo;
}

const text = new TextDecoder();

/** One pull (`Radio::pull` in serve/control.rs): what changed, then an ordinary feed. */
export function decodeServed<S>(buf: ArrayBuffer): { extra: Extra; status: S | null; rows: FeedRow[] } {
  const view = new DataView(buf);
  const n = view.getUint32(0, true);
  const extra = n ? (JSON.parse(text.decode(new Uint8Array(buf, 4, n))) as Extra) : {};
  return { extra, ...decodeFeed<S>(buf.slice(4 + n)) };
}

/** Sets the radio: last one wins, and a page that only follows never sends them. */
const STATE = new Set(['tune', 'set_mode', 'set_squelch', 'set_gain', 'set_ppm', 'set_p25_picks', 'set_site', 'share']);
/** What this page wants decoded; the radio forgets them with the page, so they are sent again when it comes back. */
const WANTS = new Set(['set_sondes', 'set_acars', 'set_meters', 'set_ships', 'set_aprs', 'set_adsb', 'set_cw', 'set_ft8', 'set_hd', 'set_band_look', 'set_air_turns', 'set_repeater_scan']);
const ORDERED = new Set([...STATE, ...WANTS, 'record', 'set_ships_tape', 'plan_stay', 'plan_end']);

/** The status comes five times a second, and one may be on its way. */
const STALE_MS = 350;

type Post = (name: string, args: unknown) => Promise<unknown>;
interface Job {
  key: string;
  name: string;
  args: unknown;
  /** See `moving`. */
  moves: boolean;
  done: ((v: unknown) => void)[];
  failed: ((e: unknown) => void)[];
}

/** Commands to the radio, one at a time so they land in the order they were given; a newer value replaces one still waiting. */
export class Commands {
  /** Nothing goes out until the page has joined. */
  held = true;
  /** When the last state command finished, ms. */
  settledAt = 0;
  private jobs: Job[] = [];
  private busy: Job | null = null;
  private wants = new Map<string, unknown>();
  /** `following`: another page steers, and nobody touched this one just now. */
  constructor(private post: Post, private following: () => boolean = () => false, private now: () => number = Date.now) {}

  static takes = (name: string) => ORDERED.has(name);

  /** A change of ours is on its way, so what the radio told us may be older than it. */
  get steering() {
    return this.jobs.some((j) => STATE.has(j.name)) || (!!this.busy && STATE.has(this.busy.name)) || this.now() - this.settledAt < 500;
  }

  /**
   * The radio is on its way to another frequency or mode, so a status that arrives now may describe the old one. Parts
   * of the page follow the status (a scan's hop, the repeater that plays) and would tune straight back.
   */
  get moving() {
    return this.jobs.some((j) => j.moves) || !!this.busy?.moves || this.now() - this.movedAt < STALE_MS;
  }
  private movedAt = -Infinity;
  private at = new Map<string, unknown>();
  /** Dragging the view sends tunes too, with the same tuned frequency: those move nothing that is heard. */
  private moves(name: string, args: unknown): boolean {
    const to = name === 'tune' ? (args as { tunedHz: number }).tunedHz : name === 'set_mode' ? (args as { mode: string }).mode : undefined;
    if (to === undefined || this.at.get(name) === to) return false;
    this.at.set(name, to);
    return true;
  }
  /** Another page moved the radio. */
  movedTo(tunedHz?: number, mode?: string) {
    if (tunedHz !== undefined) this.at.set('tune', tunedHz);
    if (mode !== undefined) this.at.set('set_mode', mode);
  }

  send(name: string, args: unknown): Promise<unknown> {
    if (WANTS.has(name)) this.wants.set(name, args);
    if (STATE.has(name) && !this.held && this.following()) return Promise.resolve(null);
    // gone while the radio is away: the page takes up its state again when it joins
    if (!STATE.has(name) && !WANTS.has(name) && this.held) return Promise.reject('The radio does not answer.');
    return new Promise((done, failed) => {
      const key = name === 'share' ? `share ${(args as { key: string }).key}` : name;
      const old = STATE.has(name) || WANTS.has(name) ? this.jobs.find((j) => j.key === key) : undefined;
      if (old) {
        old.args = args;
        old.moves = this.moves(name, args) || old.moves;
        old.done.push(done);
        old.failed.push(failed);
      } else this.jobs.push({ key, name, args, moves: this.moves(name, args), done: [done], failed: [failed] });
      this.next();
    });
  }

  /** The page has joined, or joined again: what it wants goes out; what it would set only if the radio had no state. */
  release(steers: boolean) {
    const set = steers ? this.jobs.filter((j) => STATE.has(j.name)) : [];
    this.jobs.filter((j) => !set.includes(j)).forEach((j) => j.done.forEach((f) => f(null)));
    this.jobs = [...set, ...[...this.wants].map(([name, args]) => ({ key: name, name, args, moves: false, done: [], failed: [] }))];
    this.held = false;
    this.next();
  }

  private async next() {
    if (this.busy || this.held) return;
    const job = (this.busy = this.jobs.shift() ?? null);
    if (!job) return;
    try {
      const v = await this.post(job.name, job.args);
      job.done.forEach((f) => f(v));
    } catch (e) {
      if (job.failed.length) job.failed.forEach((f) => f(e));
      else console.error(job.name, e);
    }
    if (STATE.has(job.name)) this.settledAt = this.now();
    if (job.moves) this.movedAt = this.now();
    this.busy = null;
    this.next();
  }
}

/** In the app the shell fetches the sound and plays it (src-tauri/src/speaker.rs), so none reaches the page. */
class ShellSpeaker {
  readonly running = true;
  private on = false;
  now: SoundNow = { held: 0, weak: false, breaks: 0, coming: false };
  wake() {}
  set volume(volume: number) {
    void invoke('radio_volume', { volume });
  }
  listen(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    void invoke('radio_listen', { id: away()?.id ?? '', viewer: on ? me : null });
  }
}

// ── this page ───────────────────────────────────────

const viewer = () => {
  // randomUUID is for https pages only
  const b = crypto.getRandomValues(new Uint8Array(12));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
};
const me = typeof crypto === 'undefined' ? '' : viewer();
const HEADERS = { 'x-squelch': '1', 'content-type': 'application/json' };
/** Away longer than this, and the radio has forgotten the page (`GONE_AFTER` in control.rs). */
const FORGOTTEN_MS = 8_000;
const PULL_TIMEOUT_MS = 8_000;
const LOST_AFTER_MS = 2_000;
/** Bodies up to this may still be sent while the page closes. */
const KEEPALIVE_MAX = 60_000;

const speaker = inApp ? new ShellSpeaker() : new Speaker((as, signal) => ask(`/sound?v=${me}&as=${as}`, { method: 'POST', headers: HEADERS, signal }), tellLink);
let playing = true;
let link: Link = { viewer: me, radio: null, lostAt: null, needsClick: false, behind: 0, weak: false, older: false, notice: null };
let onLinkChange: (l: Link) => void = () => {};
const events = new Map<string, Set<(payload: never) => void>>();
let onShared: (s: Shared, whole: boolean) => void = () => {};

function tellLink(change: Partial<Link> | unknown = {}) {
  link = { ...link, ...(change instanceof Event ? {} : (change as Partial<Link> | undefined)), needsClick: playing && !speaker.running };
  onLinkChange(link);
}

export function watchLink(f: (l: Link) => void) {
  onLinkChange = f;
  f(link);
}
/** `whole`: the radio's full state as the page joins, else only what changed. */
export const watchShared = (f: (s: Shared, whole: boolean) => void) => (onShared = f);
export const dismissNotice = () => tellLink({ notice: null });
export const wakeSound = () => speaker.wake();

export async function on<T>(name: string, f: (payload: T) => void): Promise<() => void> {
  const all = events.get(name) ?? new Set();
  events.set(name, all.add(f as never));
  return () => void all.delete(f as never);
}

async function post(name: string, args: unknown): Promise<unknown> {
  const body = JSON.stringify(args ?? {});
  const r = await ask(`/call/${name}?v=${me}`, { method: 'POST', headers: HEADERS, body, keepalive: name.startsWith('save_') && body.length < KEEPALIVE_MAX });
  if (r.status === 401) location.reload();
  if (!r.ok) throw await r.text();
  return r.json();
}
/** After this long without a touch, a page that does not lead follows again. */
const HAND_MS = 3_000;
let touchedAt = -Infinity;
export const following = () => !!link.radio?.lead && link.radio.lead !== me && Date.now() - touchedAt > HAND_MS;
const commands = new Commands(post, following);

// ── a recording, played here ────────────────────────

let audio: HTMLAudioElement | null = null;
let played: { file: string; url: string } | null = null;
export const recordingUrl = (file: string) => `/recordings/${encodeURIComponent(file.split(/[/\\]/).pop()!)}`;

/** Which call is the latest: an earlier one still fetching gives up, or it would leak its blob and play beside it. */
let playAsked = 0;
async function playRecording(file: string | null) {
  const turn = ++playAsked;
  audio?.pause();
  if (played) URL.revokeObjectURL(played.url);
  audio = played = null;
  if (!file) return;
  const a = new Audio();
  if (!a.canPlayType('audio/ogg; codecs=opus')) return tellLink({ notice: 'This browser cannot play Ogg Opus recordings. Download the file, or use Firefox or Chrome.' });
  const r = await ask(recordingUrl(file));
  if (turn !== playAsked) return;
  if (!r.ok) return tellLink({ notice: 'That recording is not on the radio any more.' });
  // whole, so a seek needs nothing from the radio
  const blob = await r.blob();
  if (turn !== playAsked) return;
  played = { file, url: URL.createObjectURL(blob) };
  a.src = played.url;
  a.volume = Math.min(1, volume);
  audio = a;
  await a.play().catch((e) => {
    // a later call pausing this one rejects its play()
    if (turn === playAsked) tellLink({ notice: `The recording does not play: ${e instanceof Error ? e.message : e}` });
  });
}
let volume = 0.7;

/** In the app the shell plays it, as it does the live sound; the pull asks how far it is. */
let shellPlays: Playing | null = null;
let shellFile: string | null = null;
async function playInShell(file: string | null) {
  shellFile = file;
  shellPlays = null;
  await invoke('radio_play', { id: away()?.id ?? '', file }).catch((e) => {
    if (shellFile !== file) return;
    shellFile = null;
    tellLink({ notice: `The recording does not play: ${e}` });
  });
}
async function askShell() {
  if (!inApp) return;
  const file = shellFile;
  const s = await invoke<SoundNow & { play: Playing | null }>('radio_sound').catch(() => null);
  if (!s || !(speaker instanceof ShellSpeaker)) return;
  speaker.now = s;
  if (file && file === shellFile) shellPlays = s.play && { ...s.play, file };
}
const rolling = () => (inApp ? !!shellFile && !(shellPlays && (shellPlays.paused || shellPlays.done)) : !!audio && !audio.paused);

function recordingPlayed(): Playing | null {
  if (inApp) return shellPlays;
  if (!audio || !played) return null;
  return { file: played.file, secs: audio.currentTime, len_secs: Number.isFinite(audio.duration) ? audio.duration : 0, paused: audio.paused && !audio.ended, done: audio.ended };
}

// ── calls ───────────────────────────────────────────

/** Done here: they act on the computer in front of the listener. */
const HERE: Record<string, (a: Record<string, never>) => unknown> = {
  // the radio's computer may have an Omarchy theme; this one does not
  theme: () => ({}),
  set_volume: (a) => {
    volume = speaker.volume = a.volume as number;
    if (audio) audio.volume = Math.min(1, volume);
  },
  set_playing: (a) => {
    playing = a.playing;
    if (playing) speaker.wake();
    speaker.listen(sounding());
    tellLink();
  },
  play_recording: (a) => (inApp ? playInShell(a.file) : playRecording(a.file)),
  play_pause: (a) => (inApp ? invoke('radio_play_pause', { paused: a.paused }).then(askShell) : a.paused ? audio?.pause() : audio?.play()),
  play_seek: (a) => {
    if (inApp) return invoke('radio_play_seek', { secs: a.secs }).then(askShell);
    if (audio) audio.currentTime = a.secs;
  },
  open_link: (a) => void window.open(a.url as string, '_blank', 'noopener'),
  notify: () => {},
  hold_awake: () => {},
};

export async function call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  if (HERE[name]) return HERE[name](args as never);
  return Commands.takes(name) ? commands.send(name, args) : post(name, args);
}

// ── the pull ────────────────────────────────────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sounding = () => playing && speaker.running && !rolling();

/** Resolves when the page is shown or makes sound: until then nobody is listening, and the radio may rest. */
async function wanted() {
  while (document.hidden && !sounding()) await Promise.race([sleep(1_000), new Promise((r) => document.addEventListener('visibilitychange', r, { once: true }))]);
}

let refetch: ReturnType<typeof setTimeout> | undefined;
function adopt(s: Shared) {
  if (!Object.keys(s).length) return;
  // crossed with a change of ours: ask again once ours has landed, so both pages end on the same values
  if (commands.steering) {
    clearTimeout(refetch);
    refetch = setTimeout(async () => adopt((await post('shared', {})) as Shared), 600);
    return;
  }
  touchedAt = -Infinity;
  // whoever tuned leads, though the radio has not said so yet
  if (s.tune && link.radio) link = { ...link, radio: { ...link.radio, lead: '?' } };
  commands.movedTo(s.tune?.tuned, s.mode);
  onShared(s, false);
}

/** Takes up the radio's state as another page left it, then lets this page's own wants through. */
async function join() {
  // in a browser the page is the radio's own
  if (inApp) radioOlder().then((older) => tellLink({ older }), () => {});
  const s = (await post('shared', {})) as Shared;
  // without a tune it is a radio nobody has used yet, and this page says where it goes
  commands.movedTo(s.tune?.tuned, s.mode);
  onShared(s, true);
  // what that set off runs first, and is dropped if the page follows
  await sleep(0);
  commands.release(!s.tune);
}

function tellSound() {
  const { held, weak, coming } = speaker.now;
  const [behind, poor] = sounding() && coming ? [Math.round(held * 10) / 10, weak] : [0, false];
  if (behind !== link.behind || poor !== link.weak) tellLink({ behind, weak: poor });
}

async function pull(onRow: (r: FeedRow) => void, onStatus: (s: Status) => void, joined: () => void) {
  let fresh = true;
  let okAt = Date.now();
  for (;;) {
    speaker.listen(sounding());
    await wanted();
    if (Date.now() - okAt > FORGOTTEN_MS) fresh = true;
    if (fresh) commands.held = true;
    let got: ReturnType<typeof decodeServed<Status>>;
    try {
      const r = await ask(`/feed?v=${me}&rows=${document.hidden ? 0 : 1}`, { method: 'POST', headers: HEADERS, signal: AbortSignal.timeout(PULL_TIMEOUT_MS) });
      // the radio has a new code, or forgot this browser
      if (r.status === 401) location.reload();
      if (!r.ok) throw await r.text();
      got = decodeServed<Status>(await r.arrayBuffer());
      if (got.extra.radio) tellLink({ radio: got.extra.radio });
      if (fresh) {
        await join();
        fresh = false;
        joined();
      } else if (got.extra.shared) adopt(got.extra.shared);
    } catch (e) {
      fresh = true;
      commands.held = true;
      if (Date.now() - okAt > LOST_AFTER_MS && link.lostAt === null) tellLink({ lostAt: okAt });
      await sleep(700);
      continue;
    }
    okAt = Date.now();
    if (link.lostAt !== null) tellLink({ lostAt: null });
    for (const e of got.extra.events ?? []) events.get(e.name)?.forEach((f) => guarded(e.name, () => f(e.payload as never)));
    await askShell();
    guarded('sound', tellSound);
    const { status, rows } = got;
    if (status && !commands.moving) guarded('status', () => onStatus({ ...status, playing, play: recordingPlayed() }));
    for (const r of rows) guarded('row', () => onRow(r));
  }
}

/** Starts pulling; resolves once the page has joined. */
export function start(onRow: (r: FeedRow) => void, onStatus: (s: Status) => void): Promise<void> {
  const steer = (e: Event) => {
    if (e instanceof PointerEvent && e.type === 'pointermove' && !e.buttons) return;
    touchedAt = Date.now();
    if (playing) speaker.wake();
  };
  for (const e of ['pointerdown', 'pointermove', 'click', 'wheel', 'keydown', 'input']) window.addEventListener(e, steer, { capture: true, passive: true });
  // works at once when the pairing code was typed here; else the page asks for a click
  speaker.wake();
  tellLink();
  return new Promise((joined) => void pull(onRow, onStatus, joined));
}

// ── pairing ─────────────────────────────────────────

export async function hello(): Promise<{ name: string; paired: boolean; api?: number }> {
  const r = await ask('/hello');
  if (!r.ok) throw await r.text();
  return r.json();
}

/** What went wrong, or null. */
export async function pair(code: string): Promise<string | null> {
  const r = await ask('/pair', { method: 'POST', headers: HEADERS, body: JSON.stringify({ code }) });
  return r.ok ? null : r.text();
}
