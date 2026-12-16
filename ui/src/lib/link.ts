// The one place the page reaches its radio: through Tauri in the app, over the network in a browser (`squelch serve`).
import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen as tauriListen } from '@tauri-apps/api/event';
import * as remote from './served';

/** This page runs in a browser; the radio is on another computer. */
export const served = typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window);

export const invoke: <T>(name: string, args?: Record<string, unknown>) => Promise<T> = served ? <T>(name: string, args?: Record<string, unknown>) => remote.call(name, args) as Promise<T> : tauriInvoke;

export const listen: <T>(name: string, f: (e: { payload: T }) => void) => Promise<() => void> = served ? (name, f) => remote.on(name, (payload) => f({ payload: payload as never })) : tauriListen;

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
