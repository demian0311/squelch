// Keeps one area's weather new while a map shows it. Rain and airport weather each follow their own source with it, so one
// that does not answer takes nothing from the other.
import { FRESH_MS } from './rain';

/** a drag or a wheel passes many views: weather is fetched for the one it stops at */
const SETTLE_MS = 400;
const RETRY_MS = 60_000;

export interface Source<T extends { got: number }> {
  /** what was fetched before and is still good */
  kept: () => T | null;
  /** null when it cannot be had */
  load: () => Promise<T | null>;
  show: (t: T) => void;
  /** nothing is there yet */
  waiting?: () => void;
  /** no answer, and nothing good from before */
  lost: () => void;
}

/** Shows what is kept, then fetches, again and again, until the returned function is called. */
export function follow<T extends { got: number }>({ kept, load, show, waiting, lost }: Source<T>): () => void {
  let gone = false;
  let t: ReturnType<typeof setTimeout>;
  const fetchIt = async () => {
    if (document.hidden) {
      t = setTimeout(fetchIt, RETRY_MS);
      return;
    }
    const got = await load();
    if (gone) return;
    if (got) show(got);
    else if (!kept()) lost();
    t = setTimeout(fetchIt, got ? FRESH_MS : RETRY_MS);
  };
  const old = kept();
  if (old) show(old);
  else waiting?.();
  t = setTimeout(fetchIt, old ? Math.max(SETTLE_MS, old.got + FRESH_MS - Date.now()) : SETTLE_MS);
  return () => {
    gone = true;
    clearTimeout(t);
  };
}
