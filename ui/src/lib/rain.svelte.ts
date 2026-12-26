// Whether the maps show rain: one switch for all of them, remembered. On at first (owner, 2026-12-25); nothing is fetched
// while it is off.
import { online } from 'svelte/reactivity/window';
import * as store from './store';

class Rain {
  /** the last request got no answer and there is no picture from before */
  failed = $state(false);
  private set = $state<boolean | null>(null);
  /** Read from the store when a map asks: this module is there before `store.load()` is done. */
  get on(): boolean {
    return this.set ?? store.getState('maps.rain', true);
  }
  /** Without a network there is nothing to switch, so the maps leave the button out. */
  get offered(): boolean {
    return online.current !== false && !this.failed;
  }
  toggle() {
    this.set = !this.on;
    store.setState('maps.rain', this.set);
  }
}
export const rain = new Rain();
