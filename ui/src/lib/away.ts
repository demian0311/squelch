// Which radio this page uses. In the app that is this computer's own, or another computer's (`squelch serve` there), which
// the shell reaches for the page (src-tauri/src/remote.rs). In a browser it is always the one the page came from.
// `findAway` runs before anything that asks for the radio is loaded (main.ts); picking another one loads the page again.
import { invoke } from '@tauri-apps/api/core';
import { bytesFromBase64 } from './feed';

export const inApp = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export interface Away {
  api: number;
  id: string;
  name: string;
  addr: string;
}
let at: Away | null = null;
/** The other computer's radio, in the app; null for this computer's own. */
export const away = () => at;

export async function findAway() {
  if (inApp) at = await invoke<Away | null>('radio_now').catch(() => null);
}

/** `fetch`, from the radio. */
export async function ask(path: string, init: RequestInit & { body?: string } = {}): Promise<Response> {
  if (!at) return fetch(path, init);
  const a = await invoke<{ status: number; body: string }>('radio_ask', { id: at.id, method: init.method ?? 'GET', path, body: init.body ?? '' });
  return new Response(bytesFromBase64(a.body), { status: a.status });
}

// ── the list ────────────────────────────────────────

export interface RadioRow {
  id: string;
  name: string;
  addr: string;
  known: boolean;
  paired: boolean;
  answers: boolean;
  device: string | null;
  on: boolean;
  listening: number;
  fits: boolean;
  /** It lacks something this app asks for. */
  older: boolean;
}
export interface FoundRadios {
  /** This computer's own dongle. */
  here: string | null;
  current: string | null;
  rows: RadioRow[];
}

export const findRadios = () => invoke<FoundRadios>('radios');
export const radioAt = (typed: string) => invoke<RadioRow>('radio_at', { typed });
export const pairRadio = (addr: string, code: string) => invoke<RadioRow>('pair_radio', { addr, code });
/** The radio in use lacks something this app asks for. */
export const radioOlder = () => invoke<boolean>('radio_older', { id: at?.id ?? '' });
export const forgetRadio = (id: string) => invoke<void>('forget_radio', { id });
export const keepRecording = (file: string) => invoke<string>('keep_recording', { id: at?.id ?? '', file });

/** `save` first writes what the page still holds, while it still talks to the radio it came from. */
export async function useRadio(id: string | null, save: () => Promise<unknown>) {
  await save().catch(() => {});
  await invoke('pick_radio', { id });
  location.reload();
}

/** The line under a radio's name. */
export function radioSay(r: RadioRow): string {
  if (!r.answers) return 'Does not answer';
  if (!r.fits) return 'Runs another version of Squelch. Update the older one.';
  const who = r.listening ? `${r.listening} listening` : '';
  const what = r.on ? (r.device ?? 'Starting') : 'Resting until somebody listens';
  return [what, who, r.older ? 'older Squelch, update it there' : ''].filter(Boolean).join(' · ');
}

/** A radio typed by address joins the ones found; the list's own line is newer. */
export function withTyped(rows: RadioRow[], typed: RadioRow[]): RadioRow[] {
  return [...rows, ...typed.filter((t) => !rows.some((r) => r.id === t.id))];
}
