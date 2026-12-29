// The type of each plane heard (B738), from the list downloaded in Settings and from the cards opened. Shared by Settings and the Airplanes screen.
import { getPlaneTypes, planeTypes, planeTypesSaved, removePlaneTypes } from './api';

class PlaneTypes {
  /** how many aircraft the downloaded list has */
  saved = $state(0);
  /** type by address, of the planes asked about */
  known = $state.raw<Record<string, string>>({});
  private loaded = false;
  private asked = new Set<string>();
  /** Reads whether there is a list, once. */
  async load() {
    if (this.loaded) return;
    this.loaded = true;
    this.saved = await planeTypesSaved().catch(() => 0);
  }
  /** Something else changed what is on disk. */
  async reload() {
    this.asked.clear();
    this.loaded = false;
    await this.load();
    if (!this.saved) this.known = {};
  }
  /** Looks up the planes not asked about before. */
  async ask(icaos: string[]) {
    const fresh = icaos.filter((i) => !this.asked.has(i));
    if (!this.saved || !fresh.length) return;
    for (const i of fresh) this.asked.add(i);
    const got = await planeTypes(fresh).catch(() => ({}));
    if (Object.keys(got).length) this.known = { ...this.known, ...got };
  }
  /** A card's own lookup knew the type. */
  learn(icao: string, type: string) {
    if (type && !this.known[icao]) this.known = { ...this.known, [icao]: type };
  }
  async get() {
    const rows = await getPlaneTypes();
    this.asked.clear();
    this.saved = rows;
  }
  async remove() {
    await removePlaneTypes();
    this.asked.clear();
    this.saved = 0;
    this.known = {};
  }
}
export const planeKinds = new PlaneTypes();
