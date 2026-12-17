// The radio's sound in a browser: the stream `/sound` (crates/radio/src/aircast.rs) through the cushion to the speaker.
// A page on plain http has no WebCodecs and no AudioWorklet, so the decoder is WebAssembly and the pieces are put on the
// AudioContext's clock.
import type { OpusDecoder } from 'opus-decoder';
import { Cushion, type Health } from './cushion';

const AUDIO_RATE = 48_000;
const FRAME = 960;
/** Handed to the browser ahead of time, seconds; timers come late, and what is handed over cannot be stretched. */
const AHEAD_S = 0.25;
const FEED_EVERY_MS = 50;
const AGAIN_MS = 700;
/** The radio sends silence as packets too, so this long without one is a lost link. */
const SILENT_LINK_MS = 5_000;

const [OPUS, PCM, CUT, QUIET, GAP] = [0, 1, 2, 3, 4];
export interface Packet {
  kind: number;
  body: Uint8Array;
}

/** Cuts the stream into packets, whatever pieces it comes in: kind, length (u16, little endian), body. */
export class Packets {
  private rest = new Uint8Array();
  push(bytes: Uint8Array): Packet[] {
    const all = new Uint8Array(this.rest.length + bytes.length);
    all.set(this.rest);
    all.set(bytes, this.rest.length);
    const out: Packet[] = [];
    let at = 0;
    while (at + 3 <= all.length) {
      const end = at + 3 + (all[at + 1] | (all[at + 2] << 8));
      if (end > all.length) break;
      out.push({ kind: all[at], body: all.slice(at + 3, end) });
      at = end;
    }
    this.rest = all.slice(at);
    return out;
  }
}

/** Loaded with the first sound; null where WebAssembly does not run, and the radio then sends plain samples. */
let decoder: Promise<OpusDecoder<48000> | null> | null = null;
const loadDecoder = () =>
  (decoder ??= import('opus-decoder')
    .then(async ({ OpusDecoder }) => {
      const d = new OpusDecoder({ sampleRate: AUDIO_RATE, channels: 1, streamCount: 1, coupledStreamCount: 0, channelMappingTable: [0] });
      await d.ready;
      return d;
    })
    .catch((e) => {
      console.error('no Opus here, so plain sound:', e);
      return null;
    }));

function samples(p: Packet, d: OpusDecoder<48000> | null): Float32Array | null {
  if (p.kind === QUIET) return new Float32Array(FRAME);
  if (p.kind === OPUS && d) {
    const r = d.decodeFrame(p.body);
    return r.samplesDecoded ? r.channelData[0] : null;
  }
  if (p.kind !== PCM) return null;
  const v = new DataView(p.body.buffer, p.body.byteOffset, p.body.length);
  return Float32Array.from({ length: p.body.length >> 1 }, (_, i) => v.getInt16(i * 2, true) / 32768);
}

export interface SoundNow extends Health {
  coming: boolean;
}

/** `open` asks the radio for the stream; `told` runs when the browser lets sound through or stops it. */
export class Speaker {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private level = 0.7;
  /** Where the last piece ends on the context's clock, and the pieces not played out. */
  private end = 0;
  private given = new Set<AudioBufferSourceNode>();
  private cushion = new Cushion();
  private stream: AbortController | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private coming = false;

  constructor(
    private open: (as: string, signal: AbortSignal) => Promise<Response>,
    private told: () => void,
  ) {}

  /** Also the way past the browser's "no sound before a click". */
  wake() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: AUDIO_RATE });
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.level;
      this.gain.connect(this.ctx.destination);
      this.ctx.onstatechange = this.told;
    }
    if (this.ctx.state !== 'running') this.ctx.resume().then(this.told, () => {});
  }
  get running() {
    return this.ctx?.state === 'running';
  }
  set volume(v: number) {
    this.level = v;
    if (this.gain) this.gain.gain.value = v;
  }
  get now(): SoundNow {
    const t = this.ctx?.currentTime ?? 0;
    return { ...this.cushion.health(t, Math.max(0, this.end - t)), coming: this.coming };
  }

  /** Opens or closes the stream; closed, the radio may rest. */
  listen(on: boolean) {
    if (on === !!this.stream) return;
    if (!on) {
      this.stream?.abort();
      this.stream = null;
      clearInterval(this.timer);
      this.coming = false;
      this.cut();
      return;
    }
    this.stream = new AbortController();
    this.timer = setInterval(() => this.feed(), FEED_EVERY_MS);
    void this.run(this.stream.signal);
  }

  private async run(signal: AbortSignal) {
    const d = await loadDecoder();
    while (!signal.aborted) {
      const once = new AbortController();
      const stop = () => once.abort();
      signal.addEventListener('abort', stop);
      let quiet = setTimeout(stop, SILENT_LINK_MS);
      try {
        const r = await this.open(d ? 'opus' : 'pcm', once.signal);
        if (!r.ok || !r.body) throw r.status;
        const packets = new Packets();
        const from = r.body.getReader();
        for (;;) {
          const { done, value } = await from.read();
          if (done || signal.aborted) break;
          clearTimeout(quiet);
          quiet = setTimeout(stop, SILENT_LINK_MS);
          this.coming = true;
          for (const p of packets.push(value)) this.take(p, d);
          this.feed();
        }
      } catch {
        // asked again below
      }
      clearTimeout(quiet);
      signal.removeEventListener('abort', stop);
      if (signal.aborted) return;
      this.coming = false;
      this.cushion.again();
      await new Promise((r) => setTimeout(r, AGAIN_MS));
    }
  }

  private take(p: Packet, d: OpusDecoder<48000> | null) {
    if (p.kind === CUT) return this.cut();
    if (p.kind === GAP) return this.cushion.again();
    const s = samples(p, d);
    if (s) this.cushion.put(s, this.ctx?.currentTime ?? 0);
  }

  private cut() {
    this.cushion.cut();
    this.given.forEach((s) => s.stop());
    this.given.clear();
    this.end = 0;
  }

  private feed() {
    if (!this.ctx || !this.gain || !this.running) return;
    const now = this.ctx.currentTime;
    // a little ahead, since a start in the past cuts the piece's beginning
    let end = Math.max(this.end, now + 0.02);
    const from = end;
    const pieces: Float32Array[] = [];
    while (end < now + AHEAD_S) {
      const p = this.cushion.take(now, end - now);
      if (!p) break;
      pieces.push(p);
      end += p.length / AUDIO_RATE;
    }
    if (!pieces.length) return;
    const buf = this.ctx.createBuffer(1, pieces.reduce((n, p) => n + p.length, 0), AUDIO_RATE);
    let at = 0;
    for (const p of pieces) {
      buf.copyToChannel(p as Float32Array<ArrayBuffer>, 0, at);
      at += p.length;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.gain);
    src.onended = () => this.given.delete(src);
    src.start(from);
    this.given.add(src);
    this.end = end;
  }
}
