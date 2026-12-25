// Whether the maps show rain: one switch for all of them, remembered. Off at first, and nothing is fetched while it is off.
import * as store from './store';

class Rain {
  private set = $state<boolean | null>(null);
  /** Read from the store when a map asks: this module is there before `store.load()` is done. */
  get on(): boolean {
    return this.set ?? store.getState('maps.rain', false);
  }
  toggle() {
    this.set = !this.on;
    store.setState('maps.rain', this.set);
  }
}
export const rain = new Rain();
