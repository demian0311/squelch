// Decodes the backend's `feed` answer (src-tauri/src/feed.rs, `Feed::take`), little endian:
// u32 status length (0: unchanged), the status JSON, then per row a u32 length and the row,
// itself an f64 centre and one byte per bin.

export interface FeedRow {
  centerHz: number;
  bins: Uint8Array;
}

const text = new TextDecoder();

const SAY_AGAIN_MS = 10_000;
const saidAt = new Map<string, number>();

/** One step of a pull loop. A throw must not end the loop: it is logged, not again for a while, and the answer is undefined. */
export function guarded<T>(step: string, f: () => T, now = Date.now()): T | undefined {
  try {
    return f();
  } catch (e) {
    if (now - (saidAt.get(step) ?? -Infinity) >= SAY_AGAIN_MS) {
      saidAt.set(step, now);
      console.error(`feed: ${step}`, e);
    }
    return undefined;
  }
}

/** The bytes behind a base64 string. */
export function bytesFromBase64(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function decodeFeed<S>(buf: ArrayBuffer): { status: S | null; rows: FeedRow[] } {
  const view = new DataView(buf);
  const n = view.getUint32(0, true);
  const status = n ? (JSON.parse(text.decode(new Uint8Array(buf, 4, n))) as S) : null;
  const rows: FeedRow[] = [];
  for (let at = 4 + n; at + 4 <= buf.byteLength; ) {
    const len = view.getUint32(at, true);
    rows.push({ centerHz: view.getFloat64(at + 4, true), bins: new Uint8Array(buf, at + 12, len - 8) });
    at += 4 + len;
  }
  return { status, rows };
}
