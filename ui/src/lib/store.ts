// What Squelch keeps, in files the shell owns: settings.toml and schedule.toml in the config directory,
// and state.json (this machine's memory) in the state directory. `load` runs before the page mounts, so
// the app reads these synchronously. Saves wait a moment, so a drag writes once.
// In a browser the files are the radio's, shared by every page; how this page is laid out stays in this browser.
// In the app with another computer's radio the same holds, and the layout is in this computer's own state.json.
import * as api from './api';
import { invoke as onThisComputer } from '@tauri-apps/api/core';
import { inApp } from './away';
import { served } from './link';

const SETTINGS_WAIT_MS = 500;
const STATE_WAIT_MS = 1000;

let settings: api.Settings = {};
let settingsTimer: ReturnType<typeof setTimeout> | undefined;
let state: Record<string, unknown> = {};
let stateTimer: ReturnType<typeof setTimeout> | undefined;
/** Keys changed since the last save; in a browser only these go to the radio. */
let changed = new Set<string>();
const LAYOUT = new Set(['rail', 'plan.open', 'view', 'ft8.split', 'panel.split', 'panel.size', 'stations.sort', 'ships.courseUp', 'maps.rain', 'settings.section']);
const LAYOUT_KEY = 'squelch.layout';
let firstSettings: api.SettingsFile = { settings: {}, path: null, error: null };
let schedule: api.ScheduleFile = { slots: [], path: null, error: null };
let problem: (message: string) => void = console.error;

export async function load() {
  try {
    const [f, s, raw] = await Promise.all([api.settings(), api.schedule(), api.readState()]);
    settings = f.settings;
    firstSettings = f;
    schedule = s;
    state = served ? { ...without(parseState(raw), LAYOUT), ...only(await readLayout(), LAYOUT) } : parseState(raw);
  } catch (e) {
    firstSettings = { ...firstSettings, error: String(e) };
  }
  window.addEventListener('pagehide', flush);
}

/** This computer's state.json while the radio is another's: only the layout in it is ours to change. */
let ownState: Record<string, unknown> = {};
async function readLayout() {
  if (!inApp) return parseState(localStorage.getItem(LAYOUT_KEY) ?? '');
  return (ownState = parseState(await onThisComputer('read_state')));
}
function saveLayout(): Promise<unknown> | void {
  const layout = only(state, LAYOUT);
  if (!inApp) return localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  ownState = { ...ownState, ...layout };
  return onThisComputer('save_state', { json: JSON.stringify(ownState) }).catch((e) => console.error('state file', e));
}

const only = (o: Record<string, unknown>, keys: Set<string>) => Object.fromEntries(Object.entries(o).filter(([k]) => keys.has(k)));
const without = (o: Record<string, unknown>, keys: Set<string>) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.has(k)));

/** What to send the radio and what to keep in this browser, out of the keys that changed. */
export function splitState(all: Record<string, unknown>, keys: Iterable<string>): { radio: Record<string, unknown>; here: boolean } {
  const list = [...keys];
  return { radio: Object.fromEntries(list.filter((k) => !LAYOUT.has(k)).map((k) => [k, all[k] ?? null])), here: list.some((k) => LAYOUT.has(k)) };
}

/** The app sends the file's text, a served page the object. */
export function parseState(raw: unknown): Record<string, unknown> {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export const startupSchedule = () => schedule;
export const startupSettings = () => firstSettings;
export const onProblem = (f: (message: string) => void) => (problem = f);

export const getSettings = (): Readonly<api.Settings> => settings;

export function setSetting<K extends keyof api.Settings>(key: K, value: api.Settings[K]) {
  if ((settings[key] ?? null) === (value ?? null)) return;
  settings = { ...settings, [key]: value ?? null };
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(saveSettings, SETTINGS_WAIT_MS);
}

function saveSettings(): Promise<unknown> {
  settingsTimer = undefined;
  return api.saveSettings(settings).catch((e) => problem(String(e)));
}

/** Take what the file now says. Returns false while a change of ours waits to be written. */
export function adoptSettings(next: api.Settings): boolean {
  if (settingsTimer !== undefined) return false;
  settings = next;
  return true;
}

export function getState<T>(key: string, fallback: T): T {
  return key in state ? (state[key] as T) : fallback;
}

export function setState(key: string, value: unknown) {
  state[key] = value;
  changed.add(key);
  stateTimer ??= setTimeout(saveState, STATE_WAIT_MS);
}

let pretending = false;
/** Demo mode: what the page learns from now on is made up, so state.json is left as it is until the page loads again. */
export const pretend = () => void (pretending = true);

function saveState(): Promise<unknown> {
  stateTimer = undefined;
  if (pretending) return Promise.resolve();
  const keys = changed;
  changed = new Set();
  if (!served) return api.saveState(JSON.stringify(state)).catch((e) => console.error('state file', e));
  const { radio, here } = splitState(state, keys);
  const kept = here ? saveLayout() : undefined;
  return Promise.all([kept, Object.keys(radio).length ? api.saveStateChanges(radio).catch((e) => console.error('state', e)) : undefined]);
}

/** Writes what still waits; resolves once it is written. */
export function flush(): Promise<unknown> {
  const all: Promise<unknown>[] = [];
  if (settingsTimer !== undefined) {
    clearTimeout(settingsTimer);
    all.push(saveSettings());
  }
  if (stateTimer !== undefined) {
    clearTimeout(stateTimer);
    all.push(saveState());
  }
  return Promise.all(all);
}
