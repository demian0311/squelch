// Whether the maps show weather: one switch for all of it on all of them, remembered. On at first (owner, 2026-12-25);
// nothing is fetched while it is off.
import { online } from 'svelte/reactivity/window';
import * as store from './store';

/** `quiet`: not asked yet, or an answer that needed no network */
type Answer = 'quiet' | 'came' | 'failed';

class Weather {
  /** what each source did last; `failed` only with nothing left from before */
  radar = $state<Answer>('quiet');
  airports = $state<Answer>('quiet');
  private set = $state<boolean | null>(null);
  /** Read from the store when a map asks: this module is there before `store.load()` is done. The key is older than the airports. */
  get on(): boolean {
    return this.set ?? store.getState('maps.rain', true);
  }
  /** Without a network there is nothing to switch, so the maps leave the button out. One source that answers is enough. */
  offered(withAirports: boolean): boolean {
    const all = withAirports ? [this.radar, this.airports] : [this.radar];
    return online.current !== false && (!all.includes('failed') || all.includes('came'));
  }
  toggle() {
    this.set = !this.on;
    store.setState('maps.rain', this.set);
  }
}
export const weather = new Weather();
