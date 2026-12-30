// What each airline's planes are painted like: the biggest airlines drawn by hand, every other from its logo's colours.
// Issue "Airplanes: airline colours are typed in by hand, so most airlines are grey" (#144).
import logoColours from './logocolours.json';

/** Colours only, never a logo. */
export interface Livery {
  body: string;
  belly?: string;
  /** the fuselage under the fin */
  rear?: string;
  /** a line along the windows' lower edge */
  line?: string;
  /** broad rings round the body */
  hoops?: string;
  /** the fin's bands, from the top down */
  tail: string[];
  /** the bands stand side by side instead, from the front back */
  upright?: boolean;
  /** a round mark on the fin, where the emblem is */
  mark?: string;
  engine?: string;
  /** a freighter has no windows */
  cargo?: boolean;
}

const WHITE = '#f4f7fa';
const SILVER = '#d3d9df';
const BLACK = '#1f2226';
/** An engine left unpainted. */
const BARE = '#c9d0d7';
/** No airline, or one whose colours are not known. */
export const PLAIN: Livery = { body: '#c3ccd5', tail: ['#8a96a3'] };
export const NOTHING: Livery = { body: '#76828f', tail: ['#5f6b78'], engine: '#5f6b78' };
/** Flies for several airlines in their colours, and the callsign does not say whose. */
const FOR_OTHERS: Livery = { body: WHITE, tail: ['#7f95ab'], engine: '#aeb8c2' };

// The biggest airlines by flights, worldwide; how they were picked is in docs/agents/aircraft.md. Special paint is not drawn.
const DRAWN: Record<string, Livery> = {
  // North America
  AAL: { body: SILVER, tail: ['#2a62b0', WHITE, '#cf2e3c', WHITE, '#2a62b0'], engine: '#aeb8c2' },
  DAL: { body: WHITE, belly: '#24406f', tail: ['#c8203a', '#24406f', '#c8203a'], engine: '#24406f' },
  SWA: { body: '#3557c8', belly: '#d5382f', tail: ['#f5b52e', '#d5382f', '#3557c8'], engine: '#3557c8' },
  UAL: { body: WHITE, belly: '#b9c3ce', tail: ['#1d4fb8', '#3f86e0', '#1d4fb8'], engine: '#1d4fb8' },
  ASA: { body: WHITE, rear: '#1f5c7f', tail: ['#1b4468', '#3f8fa8', '#1b4468'], engine: '#1b4468' },
  JBU: { body: WHITE, belly: '#1c3f7c', tail: ['#2f7fd0', '#7cc0ee', '#2f7fd0'], engine: '#1c3f7c' },
  FFT: { body: WHITE, tail: ['#0b7a4b', '#43ad62'], engine: '#0b7a4b' },
  AAY: { body: WHITE, rear: '#1f6fc4', tail: ['#1f6fc4', '#f7b52c', '#f08a24'], engine: '#1f6fc4' },
  ACA: { body: WHITE, belly: BLACK, tail: [BLACK], mark: '#e02b33', engine: BLACK },
  WJA: { body: WHITE, rear: '#1f7f95', tail: ['#1f7f95', '#8fd0d4', '#1d4a73'], engine: BARE },
  AMX: { body: WHITE, rear: '#10284c', tail: ['#10284c'], mark: '#d9dde3', engine: BARE },
  VOI: { body: WHITE, tail: ['#26262b'], mark: '#c84aa8', engine: '#26262b' },
  // South America
  LAN: { body: WHITE, rear: '#2b1f73', tail: ['#e8365d', '#2b1f73', '#2b1f73'], engine: BARE },
  AVA: { body: WHITE, rear: '#d9202f', tail: ['#d9202f', '#ec4a3f', '#d9202f'], engine: '#d9202f' },
  // Europe
  EZY: { body: WHITE, rear: '#ff6a13', tail: ['#ff6a13'], engine: '#ff6a13' },
  RYR: { body: WHITE, belly: '#12357f', tail: ['#12357f'], mark: '#f1c62f', engine: WHITE },
  AFR: { body: WHITE, tail: [WHITE, '#1f3a83', WHITE, '#1f3a83', WHITE, '#df2a38'], upright: true, engine: BARE },
  WZZ: { body: WHITE, rear: '#c5168c', belly: '#c5168c', tail: ['#2f2a80', '#2f2a80', '#c5168c'], engine: '#c5168c' },
  THY: { body: WHITE, tail: ['#d5202e'], mark: WHITE, engine: BARE },
  TOM: { body: '#8fcfeb', belly: WHITE, tail: ['#4fa9d8'], mark: '#d5202e', engine: '#8fcfeb' },
  PGT: { body: WHITE, tail: ['#f6a81c'], engine: BARE },
  TRA: { body: WHITE, tail: [WHITE, '#12b45a', '#12b45a'], upright: true, engine: BARE },
  DLH: { body: WHITE, rear: '#0f2350', tail: ['#0f2350'], mark: WHITE, engine: BARE },
  VLG: { body: WHITE, tail: ['#8d959d', '#b9c0c6', '#dfe3e7'], engine: '#f8c51f' },
  BAW: { body: WHITE, belly: '#2b4a86', tail: ['#cf2e3c', WHITE, '#2b4a86'], engine: '#2b4a86' },
  IBE: { body: WHITE, rear: '#d2202f', tail: ['#d2202f', '#d2202f', '#f7b61c'], upright: true, engine: BARE },
  EWG: { body: WHITE, rear: '#8f1f54', tail: ['#8f1f54', '#8f1f54', '#3aa7d0'], engine: BARE },
  EXS: { body: '#cbd1d7', tail: ['#d5202e'], engine: '#d5202e' },
  KLM: { body: '#38a4e0', belly: '#dfe5ea', line: '#1c3f7c', tail: [WHITE, '#38a4e0', WHITE], engine: BARE },
  VOE: { body: WHITE, tail: ['#d9483f', WHITE, '#d9483f', WHITE, '#d9483f'], engine: '#d9483f' },
  CFG: { body: WHITE, hoops: '#e2b23c', tail: ['#e2b23c', WHITE, '#e2b23c', WHITE, '#e2b23c'], upright: true, engine: BARE },
  // Middle East and Asia
  QTR: { body: '#dadfe3', tail: ['#dadfe3', '#7b1f4d', '#7b1f4d'], upright: true, engine: '#dadfe3' },
  UAE: { body: WHITE, tail: ['#d9222c', '#118a4a', WHITE, BLACK], upright: true, engine: BARE },
  ETD: { body: '#ece2cc', tail: ['#c79a35', '#8d6c2b', '#e2c67a'], upright: true, engine: '#ece2cc' },
  IGO: { body: WHITE, belly: '#2c2f86', rear: '#2c2f86', tail: [WHITE, '#62b5e5', '#2c2f86', '#2c2f86'], engine: '#2c2f86' },
  AIC: { body: WHITE, belly: '#c22a33', tail: ['#c22a33', '#e0a63a', '#5b2250'], upright: true, engine: '#c22a33' },
  AXB: { body: WHITE, belly: '#ee6a2c', tail: [SILVER, SILVER, '#ee6a2c', '#3bb3c8'], engine: '#ee6a2c' },
  ANA: { body: WHITE, line: '#1f56b0', tail: ['#17357f', '#17357f', '#2f86d6'], engine: BARE },
  JAL: { body: WHITE, tail: [WHITE], mark: '#cf1f2e', engine: BARE },
  KAL: { body: '#86c9ee', belly: '#dfe5ea', tail: ['#86c9ee'], mark: '#12306e', engine: '#dfe5ea' },
  CES: { body: WHITE, tail: [WHITE, '#d3222f', '#1d3f8f'], engine: BARE },
  CSN: { body: WHITE, line: '#2f86c9', tail: ['#38a0d2'], mark: '#d5202e', engine: BARE },
  CCA: { body: WHITE, line: '#2b4f9c', tail: [WHITE], mark: '#d5202e', engine: BARE },
  AXM: { body: '#d9222c', belly: WHITE, tail: ['#d9222c'], mark: WHITE, engine: '#d9222c' },
  // Oceania
  QFA: { body: WHITE, rear: '#e01a22', tail: ['#e01a22'], mark: WHITE, engine: BARE },
  VOZ: { body: WHITE, tail: [WHITE, '#d9222c', WHITE, '#d9222c', WHITE], engine: BARE },
  ANZ: { body: WHITE, rear: BLACK, tail: [BLACK], mark: WHITE, engine: BARE },
  JST: { body: SILVER, tail: [WHITE, BLACK, WHITE], mark: '#f26a21', engine: BARE },
  // freight
  FDX: { body: WHITE, rear: '#5a3a9c', tail: ['#5a3a9c', '#5a3a9c', '#f26a21'], engine: BARE, cargo: true },
  UPS: { body: WHITE, rear: '#6b4629', tail: ['#6b4629', '#f2b32a', '#6b4629'], engine: BARE, cargo: true },
};

/** Codes that fly in another's paint and only that one. */
const SAME_PAINT: Record<string, string> = {
  AAL: 'ENY PDT JIA', DAL: 'EDV', ASA: 'QXE', ACA: 'JZA', EZY: 'EJU EZS', RYR: 'RUK MAY RYS LDA', WZZ: 'WMT WUK WAZ', TOM: 'JAF TFL BLX TUI',
  TRA: 'TVF', DLH: 'CLH', IBE: 'IBS ANE', BAW: 'SHT CFE', KLM: 'KLC', AFR: 'HOP', LAN: 'TAM LPE LNE LXP LAP', AVA: 'TAI', QFA: 'QLK', UAL: 'UCA', WJA: 'WEN', JST: 'JJP',
  AXM: 'AIQ AWQ XAX', EWG: 'EWE EWL', ANA: 'AKX', JAL: 'JLJ', VOI: 'VOS', AMX: 'SLI',
};
const PAINTED_AS = new Map(Object.entries(SAME_PAINT).flatMap(([a, codes]) => codes.split(' ').map((c) => [c, a] as const)));
const HIRED = new Set(['SKW', 'RPA', 'ASH', 'GJS', 'AWI']);

/** Written by `ui/scripts/logocolours.py`: the main colours of the airline's logo, the most used first. */
const LOGO = logoColours as Record<string, string[]>;
/** Most airliners are white with the brand on the fin and the engines, so that is what a logo's colours become. */
const guessed = ([first, second]: string[]): Livery => ({ body: WHITE, tail: second ? [first, second, first] : [first], engine: first });

/** The codes drawn by hand. */
export const DRAWN_CODES = [...Object.keys(DRAWN), ...PAINTED_AS.keys(), ...HIRED];
export const hasLivery = (code: string): boolean => HIRED.has(code) || code in DRAWN || PAINTED_AS.has(code) || code in LOGO;
export function liveryOf(code: string): Livery | null {
  if (HIRED.has(code)) return FOR_OTHERS;
  const drawn = DRAWN[PAINTED_AS.get(code) ?? code];
  if (drawn) return drawn;
  return LOGO[code] ? guessed(LOGO[code]) : null;
}
