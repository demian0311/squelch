// The one place the page reaches its radio: through Tauri when it is this computer's, over the network when it is another's (`squelch serve`).
import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen as tauriListen } from '@tauri-apps/api/event';
import { away, inApp } from './away';
import * as remote from './served';

/** The radio is on another computer: this page is in a browser, or the app uses that computer's radio. */
export const served = typeof window !== 'undefined' && (!inApp || away() !== null);

/** In the app these stay this computer's, whichever radio it uses: its colours, its browser, its cache of maps. */
const OWN = new Set(['theme', 'open_link', 'notify', 'terrain_tile', 'rain', 'harbour_tile', 'harbour_ports', 'get_harbour_ports', 'remove_harbour_ports', 'offline_state', 'get_offline', 'remove_offline', 'plane_info', 'plane_photo', 'usual_route', 'plane_types', 'plane_types_saved', 'get_plane_types', 'remove_plane_types', 'ship_names', 'ship_info', 'ground', 'save_ground']);
const own = (name: string) => !served || (inApp && OWN.has(name));

export const invoke = <T>(name: string, args?: Record<string, unknown>): Promise<T> => (own(name) ? tauriInvoke<T>(name, args) : (remote.call(name, args) as Promise<T>));

export const listen = <T>(name: string, f: (e: { payload: T }) => void): Promise<() => void> => (own(name) ? tauriListen<T>(name, f) : remote.on(name, (payload) => f({ payload: payload as never })));

/** Clipboard that also works on a plain http page, where `navigator.clipboard` is missing. */
export async function copyText(s: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(s);
  const el = document.createElement('textarea');
  el.value = s;
  el.style.position = 'fixed';
  document.body.append(el);
  el.select();
  const ok = document.execCommand('copy');
  el.remove();
  if (!ok) throw new Error('not copied');
}
