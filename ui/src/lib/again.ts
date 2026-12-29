// A look-up on the internet for something that stays open, such as a card: with no answer it is asked again until one comes,
// so a card opened with no network fills in when the network is back. The engine lets a dead site rest (`net.rs`), so asking is cheap.
export const AGAIN_MS = 60_000;

/** `onFail` gets the engine's reason ("no network"), once per failed try. Returns the stop. */
export function askUntil<T>(ask: () => Promise<T>, onAnswer: (v: T) => void, onFail: (why: string) => void = () => {}): () => void {
  let gone = false;
  let t: ReturnType<typeof setTimeout>;
  const go = () =>
    ask().then(
      (v) => {
        if (!gone) onAnswer(v);
      },
      (e) => {
        if (gone) return;
        onFail(String(e));
        t = setTimeout(go, AGAIN_MS);
      },
    );
  go();
  return () => {
    gone = true;
    clearTimeout(t);
  };
}
