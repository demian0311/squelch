// The harbour maps downloaded in Settings or on the map, shared by Settings and the Ships map; read from disk on first use.
import { getHarbourPorts, harbourPorts, removeHarbourPorts } from './api';
import { readPorts, type Port } from './harbour';

class Ports {
  list = $state.raw<Port[]>([]);
  /** the disk has been read, so an empty list means none are saved */
  ready = $state(false);
  private asked = false;
  /** Reads what is on disk, once. */
  async load() {
    if (this.asked) return;
    this.asked = true;
    const json = await harbourPorts().catch(() => null);
    if (json && !this.list.length) this.list = readPorts(json);
    this.ready = true;
  }
  /** Something else changed what is on disk. */
  async reload() {
    this.asked = true;
    const json = await harbourPorts().catch(() => null);
    this.list = json ? readPorts(json) : [];
    this.ready = true;
  }
  async get() {
    this.list = readPorts(await getHarbourPorts());
  }
  async remove() {
    await removeHarbourPorts();
    this.list = [];
  }
}
export const ports = new Ports();
