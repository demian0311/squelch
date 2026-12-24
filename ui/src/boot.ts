import { mount, unmount } from 'svelte';
import App from './App.svelte';
import PairScreen from './components/PairScreen.svelte';
import RadioScreen from './components/RadioScreen.svelte';
import { away, inApp } from './lib/away';
import { served } from './lib/link';
import { hello } from './lib/served';
import { load } from './lib/store';
import { apply, resolve } from './lib/theme';

// the pairing and radio screens come before any setting is read
apply(resolve({}, 'auto', matchMedia('(prefers-color-scheme: dark)').matches));

const target = document.getElementById('app')!;

/** A radio on another computer has to answer and know us first: the code it printed, typed once. */
async function ready() {
  if (!served) return;
  const radio = await hello().catch(() => null);
  if (radio?.paired && (!inApp || radio.api === away()?.api)) return;
  if (inApp) {
    // ends by loading the page again
    mount(RadioScreen, { target, props: { waitFor: away() } });
    return new Promise<void>(() => {});
  }
  await new Promise<void>((done) => {
    const screen = mount(PairScreen, { target, props: { name: radio?.name ?? null, onPaired: () => void unmount(screen).then(done) } });
  });
}

// the app reads its files synchronously from here on
ready().then(load).then(() => mount(App, { target }));
