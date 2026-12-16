import { mount, unmount } from 'svelte';
import App from './App.svelte';
import PairScreen from './components/PairScreen.svelte';
import './app.css';
import { served } from './lib/link';
import { hello } from './lib/served';
import { load } from './lib/store';

const target = document.getElementById('app')!;

/** In a browser, the code the radio printed opens it once; after that this browser is known. */
async function paired() {
  if (!served) return;
  const radio = await hello().catch(() => null);
  if (radio?.paired) return;
  await new Promise<void>((done) => {
    const screen = mount(PairScreen, { target, props: { name: radio?.name ?? null, onPaired: () => void unmount(screen).then(done) } });
  });
}

// the app reads its files synchronously from here on
paired().then(load).then(() => mount(App, { target }));
