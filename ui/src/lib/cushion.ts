// Sound held in hand so a late network is not heard, for a browser. The app's twin is crates/radio/src/cushion.rs, which
// says how it works: change both.
const RATE = 48_000;
/** What `take` gives at a time, 20 ms. */
export const STEP = 960;
const LEAD = 0.3;
const LEAST = 0.5;
const MOST = 1.5;
const USUAL = 1.0;
const SPARE = 0.3;
const SPEED = 0.03;
const SLACK = 0.05;
const SLACK_OVER = 0.2;
const FAR_OVER = 0.8;
const WATCH = 300;
const PIECE = 30;
const DRIFT = 0.002;
const STARTING = 4;
const SOON = 20;
const WEAK_FOR = 60;
const SHORT = 240;
const LONG = 960;
const FADE = 240;

export interface Health {
  /** Seconds behind the radio. */
  held: number;
  weak: boolean;
  breaks: number;
}

const silent = (x: Float32Array, from: number) => {
  if (from + STEP > x.length) return false;
  for (let i = from; i < from + STEP; i++) if (x[i] !== 0) return false;
  return true;
};

export class Cushion {
  /** Held sound from `at` to `end`; before it, up to `LONG` already played, for the splices. */
  private x = new Float32Array(RATE * 4);
  private at = 0;
  private end = 0;
  private playing = false;
  private owed = 0;
  private got = 0;
  private earliest: [number, number] | null = null;
  private late: [number, number][] = [];
  private since: number | null = null;
  private breaks = 0;
  private broke: number | null = null;
  private lead = LEAD;
  private fadeIn = true;
  private heard = false;

  /** Sound arrived at `now`, in seconds of any steady clock. */
  put(samples: Float32Array, now: number) {
    this.heard ||= samples.some((s) => s !== 0);
    if (this.heard) {
      if (this.end + samples.length > this.x.length) {
        const keep = Math.max(0, this.at - LONG);
        const held = this.x.subarray(keep, this.end);
        const to = held.length + samples.length > this.x.length / 2 ? new Float32Array(this.x.length * 2) : this.x;
        if (to === this.x) to.copyWithin(0, keep, this.end);
        else to.set(held);
        [this.x, this.at, this.end] = [to, this.at - keep, held.length];
      }
      this.x.set(samples, this.end);
      this.end += samples.length;
    }
    this.got += samples.length / RATE;
    this.since ??= now;
    if (now - this.since < STARTING) return this.again();
    const off = now - this.got;
    const first = this.earliest ? Math.min(off, this.earliest[0] + (now - this.earliest[1]) * DRIFT) : off;
    this.earliest = [first, now];
    const last = this.late.at(-1);
    if (last && now - last[0] < PIECE) last[1] = Math.max(last[1], off - first);
    else this.late.push([now, off - first]);
    while (this.late.length && now - this.late[0][0] > WATCH) this.late.shift();
  }

  /** What is held belongs to another station. What was learned about the link stays. */
  cut() {
    this.at = this.end = this.owed = 0;
    this.playing = this.heard = false;
    this.fadeIn = true;
    this.lead = LEAD;
    this.again();
  }
  /** The connection is new: what was on its way is lost, and the clock starts again. */
  again() {
    this.got = 0;
    this.earliest = null;
  }
  get held() {
    return (this.end - this.at) / RATE;
  }
  /** Seconds this link needs. */
  target(now: number): number {
    const worst = Math.max(0, ...this.late.map(([, l]) => l)) + SPARE;
    const young = this.since === null || now - this.since < WATCH;
    return Math.min(MOST, Math.max(worst, young ? USUAL : LEAST));
  }
  /** `further` is what was taken and not heard yet, in seconds. */
  health(now: number, further: number): Health {
    const weak = this.target(now) > MOST - 0.1 || (this.broke !== null && now - this.broke < WEAK_FOR);
    return { held: this.held + further, weak, breaks: this.breaks };
  }

  /** The next bit to play, about `STEP` long; null while there is not enough. */
  take(now: number, further: number): Float32Array | null {
    if (!this.playing) {
      if (this.held < this.lead) return null;
      this.playing = this.fadeIn = true;
    }
    const target = this.target(now);
    if (this.held + further > target + FAR_OVER) {
      this.at = this.end - Math.floor(Math.max(0, target - further) * RATE);
      this.fadeIn = true;
    }
    const left = this.end - this.at;
    if (left < STEP) {
      // out of sound: end softly and gather again
      const out = new Float32Array(STEP);
      out.set(this.x.subarray(this.at, this.end));
      const n = Math.min(left, FADE);
      for (let i = 0; i < n; i++) out[left - n + i] *= 1 - (i + 1) / n;
      this.at = this.end;
      this.playing = false;
      this.owed = 0;
      this.breaks++;
      this.lead = this.broke !== null && now - this.broke < SOON ? target : LEAD;
      this.broke = this.since !== null && now - this.since > STARTING ? now : null;
      return out;
    }
    // what is on its way counts, or every late arrival would slow the sound
    const coming = this.earliest ? Math.min(MOST, Math.max(0, now - this.earliest[0] - this.got)) : 0;
    const off = target - (this.held + further + coming);
    const held = this.x.subarray(0, this.end);
    if (silent(held, this.at)) {
      this.owed = 0;
      if (off > 0) return new Float32Array(STEP);
      if (off < -SLACK && silent(held, this.at + STEP)) this.at += STEP;
    } else if (off > SLACK) this.owed = Math.max(0, this.owed) + STEP * SPEED;
    else if (off < -SLACK_OVER) this.owed = Math.min(0, this.owed) - STEP * SPEED;
    else this.owed = 0;
    const piece = this.splice();
    const n = piece?.length ?? 0;
    const out = new Float32Array(n + STEP);
    if (piece) out.set(piece);
    out.set(this.x.subarray(this.at, this.at + STEP), n);
    this.at += STEP;
    if (this.fadeIn) for (let i = 0; i < FADE; i++) out[i] *= i / FADE;
    this.fadeIn = false;
    return out;
  }

  /** Plays one period twice, or leaves one out, where the sound repeats best. */
  private splice(): Float32Array | null {
    const { x, at } = this;
    const more = this.owed > 0;
    if (Math.abs(this.owed) < LONG / 2 || (more && at < LONG) || this.end < at + 2 * LONG + STEP) return null;
    const alike = (lag: number, every: number) => {
      const other = more ? at - lag : at + lag;
      let ab = 0;
      let bb = 1e-9;
      for (let i = 0; i < LONG / 2; i += every) {
        ab += x[at + i] * x[other + i];
        bb += x[other + i] * x[other + i];
      }
      return ab / Math.sqrt(bb);
    };
    const best = (from: number, to: number, step: number, every: number) => {
      let [lag, most] = [from, -Infinity];
      for (let l = from; l <= to; l += step) {
        const a = alike(l, every);
        if (a >= most) [lag, most] = [l, a];
      }
      return lag;
    };
    const near = best(SHORT, LONG, 4, 4);
    const lag = best(Math.max(SHORT, near - 4), Math.min(LONG, near + 4), 1, 1);
    const from = more ? at - lag : at + lag;
    const out = new Float32Array(lag);
    for (let i = 0; i < lag; i++) {
      const w = (i + 0.5) / lag;
      out[i] = x[at + i] * (1 - w) + x[from + i] * w;
    }
    if (more) this.owed -= lag;
    else {
      this.at += 2 * lag;
      this.owed += lag;
    }
    return out;
  }
}
