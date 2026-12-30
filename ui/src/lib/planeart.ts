// What each kind of plane looks like, in its airline's colours: from the side for the list, from above for the map.
// Issue "Airplanes: draw each kind of plane, in its airline's colours" (#109), mockup https://claude.ai/artifact/SF5TiySzpQNnGKYe7Yrynz, option 1.
import type { Climb } from './adsb';
import { hasLivery, liveryOf, NOTHING, PLAIN, type Livery } from './liveries';
import { outline } from './shadow';
import type { Layer } from './shipart';

const DARK = '#2a3542';
const GREY = '#98a4b0';
const WING = '#aab5c0';

export const KINDS = ['wide', 'narrow', 'regional', 'business', 'turboprop', 'high', 'low', 'heli', 'unknown'] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_WORD: Record<Kind, string> = {
  wide: 'Wide airliner', narrow: 'Airliner', regional: 'Regional jet', business: 'Business jet', turboprop: 'Turboprop',
  high: 'Light, high wing', low: 'Light, low wing', heli: 'Helicopter', unknown: 'Not known yet',
};

/** The airline in a callsign: UAL2128. A tail number such as N45941 has none. */
const liveryCode = (callsign: string | null | undefined) => callsign?.match(/^([A-Z]{3})\d/)?.[1] ?? '';

// ICAO type designators (B738, C172). A type in no row falls back to the size the plane sends.
const TYPES: [Kind, RegExp][] = [
  ['regional', /^(CRJ\w|E135|E145|E45X|F70|F100|B712|B72\d|MD[89]\d|DC9\d)$/],
  ['wide', /^(A30\d|A310|A3ST|A33\d|A34\d|A35\w|A38\d|B74\w|B76\d|B77\w|B78\w|BLCF|MD11|DC10|L101|IL[89]6|A124|C5M|C17)$/],
  ['narrow', /^(A318|A319|A320|A321|A19N|A2[01]N|BCS[13]|B70\d|B73\w|B3[789X]M|B75\d|E170|E75[LS]|E19[05]|E29[05]|P8|K35\w|E3[A-Z]{2}|E6)$/],
  ['business', /^(C25\w|C5[0126]\w|C55\w|C650|C68\w|C700|C750|CL30|CL35|CL60|GL(EX|F\d|5T|6T|7T)|GA[4-8]C|G[12]\d0|GALX|ASTR|F2TH|F900|FA\w[0X]|LJ\d\d|H25\w|HDJT|E50P|E55P|E545|E550|E35L|BE40|PRM1|PC24|EA50|SF50|WW24|MU30)$/],
  ['turboprop', /^(BE20|BE9[9LT]|BE10|BE30|B350|B190|PC12|PC6T|P46T|TBM\d|C208|C441|C425|P180|SW[234]|DH8\w|DHC[67]|AT[47]\d|SF34|MU2|AC9[05]|D328|E110|E120|JS\d\d|PAY\d|C130|C30J|K100|SH[36]\d|C212)$/],
  ['heli', /^(R22|R44|R66|B06T?|B47\w|B105|B212|B222|B230|B407|B41[27]|B42[79]|B430|B505|AS[356]\d|EC\d\d|EH10|H\d\d|H500|H269|UH1|UH12|A109|A119|A129|A139|A149|A169|A189|S61|S7[06]|S92|EN\d\d|G2CA|NH90|MD52|MD60|EXPL|LYNX|GAZL|V22)$/],
  ['high', /^(C1[2-7]\d|C18[0-25]|C19[05]|C20\d|C210|[TP]2(06|07|10)|C7[27]R|C82[RST]|C33[67]|P337|BL\d+|CH7[AB05]|CC1[189]|P[AP]1[1-8]|PA2[02]|J[345]|HUSK|M[4-8]|MT|TAY[BD]|L8|S108|FOX|KITF|CH60|CH80|C42|P06T|P208|P68|DHC[23]|FDCT|GA8|AR11|AR15|AC50)$/],
  ['low', /^(P28\w|P32\w|PA2[3-8]|PA3\d|PA4\d|M20\w|SR2\d|S22T|AA\d|BE\d\d|C188|C310|C340|C40\d|C414|C421|DA\d\d|DV20|DR40|RV\d+|COL\d|LNC\d|T6|TEX2|T28|T34\w|ST75|ERCO|TB\d\d|TOBA|TRIN|TAMP|P51|AC11|AT\dT|G115|VELO|GLAS|GLST|SONX|AEST|RC3|NAVI|DHC1|CRUZ|SIRA|LGEZ|VEZE)$/],
];
const BY_SIZE: Record<string, Kind> = { Light: 'high', Medium: 'business', Large: 'narrow', 'High vortex': 'narrow', Heavy: 'wide', Helicopter: 'heli' };

export function kindOf(type: string | null | undefined, category: string | null | undefined, airline = false): Kind {
  const byType = type && TYPES.find(([, r]) => r.test(type))?.[0];
  return byType || BY_SIZE[category ?? ''] || (airline ? 'narrow' : 'unknown');
}

/** One plane's drawing: its kind, and its colours by the airline's code ('' for plain). */
export interface Look {
  kind: Kind;
  airline: string;
}
export function lookOf(p: { callsign: string | null; category: string | null }, type?: string | null): Look {
  const code = liveryCode(p.callsign);
  const airline = hasLivery(code) ? code : '';
  return { kind: kindOf(type, p.category, !!airline), airline };
}
const coloursOf = (l: Look): Livery => liveryOf(l.airline) ?? (l.kind === 'unknown' ? NOTHING : PLAIN);

const n = (v: number) => String(Math.round(v * 100) / 100);
const box = (x: number, y: number, w: number, h: number) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`;
const dot = (x: number, y: number, r: number) => `M${n(x - r)} ${n(y)}a${r} ${r} 0 1 0 ${n(2 * r)} 0a${r} ${r} 0 1 0 ${n(-2 * r)} 0z`;
const pod = (x: number, y: number, w: number, h: number) => `M${n(x + h / 2)} ${n(y)}h${n(w - h)}a${n(h / 2)} ${n(h / 2)} 0 0 1 0 ${n(h)}h${n(h - w)}a${n(h / 2)} ${n(h / 2)} 0 0 1 0 ${n(-h)}z`;
const row = (count: number, f: (i: number) => string) => Array.from({ length: count }, (_, i) => f(i)).join('');
const both = (f: (s: number) => string) => f(1) + f(-1);

// ---- from the side: nose right, about 100 long, the ground at y 0 ----
export const SIDE_BOX = '-55 -45 107 46';
type Point = [number, number];
/** The fin's corners: top back, top front, bottom front, bottom back. */
const FIN: Record<Kind, [Point, Point, Point, Point]> = {
  wide: [[-52, -43], [-42, -43], [-25, -22], [-45, -19]],
  narrow: [[-51, -39], [-42, -39], [-27, -19], [-46, -17]],
  regional: [[-50, -33], [-41, -33], [-28, -15.5], [-43, -13.5]],
  business: [[-46, -32], [-37, -32], [-24, -15.5], [-40, -14]],
  turboprop: [[-49, -33], [-38, -33], [-26, -17], [-42, -14.5]],
  high: [[-48, -32], [-40, -32], [-28, -18], [-46, -15]],
  low: [[-48, -31], [-41, -31], [-28, -17], [-46, -14]],
  heli: [[-50, -30], [-44, -30], [-40, -18], [-46, -17]],
  unknown: [[-51, -39], [-42, -39], [-27, -19], [-46, -17]],
};
/** The fin in its bands, top down or (`upright`) front to back, then the round mark. */
function fin(kind: Kind, l: Livery): Layer[] {
  const [topBack, topFront, frontLow, backLow] = FIN[kind];
  const between = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const quad = (...p: Point[]) => `M${p.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z`;
  const bands = l.tail.map((fill, i) => {
    const [t, u] = [i / l.tail.length, (i + 1) / l.tail.length];
    const d = l.upright
      ? quad(between(topFront, topBack, t), between(frontLow, backLow, t), between(frontLow, backLow, u), between(topFront, topBack, u))
      : quad(between(topBack, backLow, t), between(topFront, frontLow, t), between(topFront, frontLow, u), between(topBack, backLow, u));
    return { fill, d };
  });
  if (!l.mark) return bands;
  const [x, y] = between(between(topBack, backLow, 0.42), between(topFront, frontLow, 0.42), 0.48);
  return [...bands, { fill: l.mark, d: dot(x, y, 3.6) }];
}
const NARROW = 'M-49 -16C-42 -19 -36 -19.5 -28 -19.5H33C42 -19.5 48 -14.5 50 -10.5C48 -7 42 -6 35 -6H-18C-30 -6 -41 -12 -49 -16Z';
const PROP_PLANE_WHEELS = 'M-4 -7V-2M30 -8V-2';

const BODY: Record<Kind, (l: Livery) => Layer[]> = {
  wide: (l) => [
    { fill: l.body, d: 'M-49 -18C-42 -22 -36 -23 -28 -23H32C42 -23 48 -16 50 -11C48 -6 42 -4.5 34 -4.5H-16C-30 -4.5 -41 -12 -49 -18Z' },
    ...(l.rear ? [{ fill: l.rear, d: 'M-49 -18C-42 -22 -36 -23 -28 -23H-22L-32 -8.2C-39 -11.5 -44 -14.6 -49 -18Z' }] : []),
    ...(l.belly ? [{ fill: l.belly, d: 'M-40 -12.8C-32 -7.4 -26 -4.5 -16 -4.5H34C42 -4.5 48 -6 50 -11C40 -9 -20 -9 -40 -12.8Z' }] : []),
    ...(l.hoops ? [{ fill: l.hoops, d: row(7, (i) => box(-22 + i * 8, -23, 4, 18.5)) + 'M-38 -22.5L-34 -23V-9L-38 -11.2Z' }] : []),
    ...(l.line ? [{ fill: l.line, d: 'M-44 -14.6H49.4L48 -12.4H-40Z' }] : []),
    { fill: DARK, d: (l.cargo ? box(28, -18, 1, 9) : row(24, (i) => box(-30 + i * 2.7, -17, 1.4, 2))) + 'M41 -20L46.5 -15.5H40Z' },
    { fill: l.engine ?? GREY, d: pod(-3, -6.5, 17, 7) },
    { fill: GREY, d: 'M-46 -17L-54 -14H-47L-34 -16ZM14 -9L-16 -2.5H-23L-8 -11Z' },
  ],
  narrow: (l) => [
    { fill: l.body, d: NARROW },
    ...(l.rear ? [{ fill: l.rear, d: 'M-49 -16C-42 -19 -36 -19.5 -28 -19.5H-23L-31 -8.8C-38 -11 -44 -13.8 -49 -16Z' }] : []),
    ...(l.belly ? [{ fill: l.belly, d: 'M-41 -12.4C-33 -8.6 -26 -6 -18 -6H35C42 -6 48 -7 50 -10.5C40 -9.4 -20 -9.4 -41 -12.4Z' }] : []),
    ...(l.hoops ? [{ fill: l.hoops, d: row(7, (i) => box(-22 + i * 8, -19.5, 4, 13.5)) + 'M-38 -18.8L-34 -19.3V-9.7L-38 -11Z' }] : []),
    ...(l.line ? [{ fill: l.line, d: 'M-43 -12.6H49L49.8 -10.8H-38Z' }] : []),
    { fill: DARK, d: (l.cargo ? box(28, -16, 1, 7) : row(20, (i) => box(-28 + i * 3.1, -15, 1.6, 2.1))) + 'M41 -17.6L46 -14H40Z' },
    { fill: l.engine ?? GREY, d: pod(-1, -6.5, 13, 5.4) },
    { fill: GREY, d: 'M-46 -15L-54 -12H-47L-34 -14ZM12 -8.5L-14 -3H-20L-7 -10Z' },
  ],
  regional: (l) => [
    { fill: l.body, d: 'M-46 -13C-38 -16 -30 -16 -22 -16H30C40 -16 47 -12 50 -9.5C47 -7 40 -6 32 -6H-18C-30 -6 -40 -10 -46 -13Z' },
    { fill: DARK, d: row(15, (i) => box(-14 + i * 3.2, -13, 1.6, 2)) + 'M40 -14.6L45 -11.6H39Z' },
    { fill: l.tail[0], d: 'M-54 -34.5H-38L-41 -32H-54Z' },
    { fill: l.engine ?? GREY, d: pod(-34, -17.5, 14, 5.4) },
    { fill: GREY, d: 'M6 -7.5L-14 -3H-19L-9 -8.5Z' },
  ],
  business: (l) => [
    { fill: l.body, d: 'M-44 -14C-34 -17 -26 -17 -18 -17H20C32 -17 34 -13 48 -9.5C44 -6.4 36 -6 28 -6H-14C-28 -6 -38 -11 -44 -14Z' },
    { fill: l.tail[0], d: 'M-30 -9.8H45L44 -8.4H-26ZM-50 -33.5H-34L-37 -31H-50Z' },
    { fill: DARK, d: row(6, (i) => dot(-6 + i * 5.4, -12.6, 1.2)) + 'M28 -15.4L36 -12.6H27Z' },
    { fill: l.engine ?? GREY, d: pod(-31, -18.4, 14, 5.6) },
    { fill: GREY, d: 'M4 -7L-14 -3H-19L-9 -8Z' },
  ],
  turboprop: (l) => [
    { fill: l.body, d: 'M-46 -14C-34 -18 -28 -18.5 -18 -18.5H16C26 -18.5 28 -14.5 42 -12.5C47 -11 47 -7 40 -6H-14C-28 -6 -38 -10 -46 -14Z' },
    { fill: l.tail[0], d: 'M-34 -10H45L44 -8.4H-28ZM-54 -34.5H-36L-39 -32H-54Z' },
    { fill: DARK, d: row(6, (i) => dot(-12 + i * 5.6, -14, 1.4)) + 'M20 -17L28 -13.6H19Z' },
    { fill: l.engine ?? GREY, d: pod(-2, -11, 22, 6) + 'M4 -7H-14L-12 -4.8H4Z' },
    { fill: GREY, d: box(20, -19, 1.6, 22) },
  ],
  high: (l) => [
    { fill: GREY, d: PROP_PLANE_WHEELS, line: 1.6 },
    { fill: l.body, d: 'M-47 -16L-16 -21L-8 -27H14L22 -19L42 -17C46 -14 46 -9 42 -7H2C-12 -7 -34 -13 -47 -16Z' + box(-12, -29.6, 28, 3) },
    { fill: l.tail[0], d: 'M-42 -14.6L-10 -13H45V-11H-14Z' },
    { fill: GREY, d: 'M8 -9L4 -26', line: 1.4 },
    { fill: DARK, d: 'M-6 -25H4V-18H-13ZM6 -25H13L19 -18H6Z' + dot(-4, -2, 3) + dot(30, -2, 3) },
    { fill: GREY, d: box(-48, -15, 12, 2) + box(46, -23, 1.6, 22) },
  ],
  low: (l) => [
    { fill: GREY, d: PROP_PLANE_WHEELS, line: 1.6 },
    { fill: l.body, d: 'M-47 -15L-20 -19L-8 -27H4L20 -18L42 -16C46 -13 46 -9 42 -7H2C-12 -7 -34 -12 -47 -15Z' },
    { fill: l.tail[0], d: 'M-42 -13.4L-10 -12H45V-10H-14Z' },
    { fill: DARK, d: 'M-7 -25H-1V-18H-16ZM1 -25H4L15 -18H1Z' + dot(-4, -2, 3) + dot(30, -2, 3) },
    { fill: GREY, d: 'M-14 -8H18L14 -5.4H-12Z' + box(-49, -14, 13, 2) + box(46, -22, 1.6, 21) },
  ],
  heli: (l) => [
    { fill: l.body, d: 'M-46 -21H-6V-16L-44 -18ZM-14 -22C-4 -27 14 -27 24 -21C32 -16 34 -10 28 -7H-2C-12 -8 -16 -16 -14 -22Z' },
    { fill: DARK, d: 'M10 -23.4C20 -22 27 -17 29 -12H10Z' + box(-8, -21, 12, 8) },
    // grey, not dark: the rotor lies on the list's own background
    { fill: GREY, d: box(2, -33, 2.4, 8) + box(-40, -34, 88, 1.8) + dot(-47, -20, 5) },
    { fill: GREY, d: 'M-8 -1H26M0 -7V-1M18 -7V-1', line: 1.8 },
  ],
  unknown: (l) => [
    { fill: l.body, d: NARROW },
    { fill: l.tail[0], d: 'M12 -8.5L-14 -3H-20L-7 -10Z' },
  ],
};

// a drawing is made once for each kind and airline, then kept
function kept<T>(make: (l: Look) => T): (l: Look) => T {
  const all = new Map<string, T>();
  return (l) => {
    const key = `${l.kind} ${l.airline}`;
    if (!all.has(key)) all.set(key, make(l));
    return all.get(key)!;
  };
}
export const sideOf = kept((l: Look): Layer[] => [...fin(l.kind, coloursOf(l)), ...BODY[l.kind](coloursOf(l))]);

// ---- from above: nose up, 100 long (-50..50) ----
/** `sweep`: how far the wing tips lie behind the wing's root. */
interface Plan {
  span: number;
  body: number;
  chord: number;
  sweep: number;
  /** engines under the wing or on the tail, or propellers on the wing or the nose */
  power: 'wing' | 'tail' | 'props' | 'nose' | 'none';
}
const PLAN: Record<Exclude<Kind, 'heli'>, Plan> = {
  wide: { span: 94, body: 10, chord: 20, sweep: 30, power: 'wing' },
  narrow: { span: 92, body: 10, chord: 18, sweep: 24, power: 'wing' },
  regional: { span: 78, body: 9, chord: 15, sweep: 20, power: 'tail' },
  business: { span: 84, body: 9, chord: 16, sweep: 18, power: 'tail' },
  turboprop: { span: 104, body: 10, chord: 14, sweep: 3, power: 'props' },
  high: { span: 128, body: 11, chord: 18, sweep: 0, power: 'nose' },
  low: { span: 114, body: 10, chord: 22, sweep: 4, power: 'nose' },
  unknown: { span: 92, body: 10, chord: 18, sweep: 24, power: 'none' },
};
/** Leaves two trails of smoke; the rest leave one. */
export const isJet = (k: Kind) => k === 'wide' || k === 'narrow' || k === 'regional' || k === 'business';
/** How long each kind is drawn on the map, px. */
export const LONG_PX: Record<Kind, number> = { wide: 38, narrow: 32, regional: 28, business: 26, turboprop: 26, high: 23, low: 23, heli: 28, unknown: 24 };

/** Both wings as one shape: the middle of the front edge, the tip and its depth, the middle of the back edge. */
const tipToTip = (front: number, half: number, tip: number, deep: number, back: number) =>
  `M0 ${n(front)}L${n(half)} ${n(tip)}V${n(tip + deep)}L0 ${n(back)}L${n(-half)} ${n(tip + deep)}V${n(tip)}Z`;

// every shape here runs clockwise: in `outlineOf` two that overlap and run opposite ways would leave a hole (seen in the shadows, #125)
const flatOf = kept((look: Look): Layer[] => {
  const l = coloursOf(look);
  if (look.kind === 'heli')
    return [
      { fill: WING, d: 'M-34 -38L-31 -41L34 26L31 29ZM31 -41L34 -38L-31 29L-34 26Z' },
      { fill: l.tail[0], d: 'M-3 0H3L2 48H-2ZM-9 43H9V48H-9Z' },
      { fill: l.body, d: 'M0 -30C10 -30 12 -14 10 0Q6 14 0 14Q-6 14 -10 0C-12 -14 -10 -30 0 -30Z' },
      { fill: DARK, d: 'M-7 -20Q0 -28 7 -20V-14H-7Z' },
    ];
  const { span, body, chord, sweep, power } = PLAN[look.kind];
  const edge = l.upright ? l.tail : [...l.tail].reverse();
  const [half, side, root] = [span / 2, body / 2, sweep > 10 ? -12 : -22];
  const tip = root + sweep + chord * 0.45;
  const tail = half * 0.4;
  const driven = {
    wing: () => both((s) => box(s * 17 - 3, root + 3, 6, 13)),
    tail: () => both((s) => box(s * (side + 3) - 2.6, 16, 5.2, 14)),
    props: () => both((s) => box(s * 18 - 2.5, root - 8, 5, 16) + box(s * 18 - 9, root - 10, 18, 2.4)),
    nose: () => box(-16, -52, 32, 3),
    none: () => '',
  }[power]();
  return [
    ...(driven ? [{ fill: l.engine ?? GREY, d: driven }] : []),
    { fill: WING, d: tipToTip(root, half, tip, chord * 0.36, root + chord + sweep * 0.35) },
    { fill: l.tail[0], d: tipToTip(32, tail, 35 + sweep * 0.35, 6, 45) },
    { fill: l.body, d: `M0 -50C${n(side * 0.8)} -48 ${n(side)} -40 ${n(side)} -32V26L${n(side * 0.35)} 50H${n(-side * 0.35)}L${n(-side)} 26V-32C${n(-side)} -40 ${n(-side * 0.8)} -48 0 -50Z` },
    ...(l.rear ? [{ fill: l.rear, d: `M${n(-side)} 22H${n(side)}V26L${n(side * 0.35)} 50H${n(-side * 0.35)}L${n(-side)} 26Z` }] : []),
    ...(l.hoops ? [{ fill: l.hoops, d: row(7, (i) => box(-side, -30 + i * 8, body, 4)) }] : []),
    // the fin's edge, front to back: what is seen of it from above
    ...edge.map((fill, i) => ({ fill, d: box(-2.2, 24 + (i * 24) / edge.length, 4.4, 24 / edge.length) })),
  ];
});
/** How far a plane that climbs or descends is tipped on the map, degrees: a real climb, 3 to 8, would not show (#134). */
const TIP = (42 * Math.PI) / 180;
/** How far off it is looked at from, in the drawing's units: near, so the high end is clearly larger. */
const EYE = 130;
/** A drawing turned about its middle, the nose up toward the eye or down away from it. Its curves become short lines. */
function tip(layers: Layer[], up: boolean): Layer[] {
  const [sin, cos] = [Math.sin(TIP) * (up ? 1 : -1), Math.cos(TIP)];
  const seen = ([x, y]: Point) => {
    const near = EYE / (EYE + y * sin);
    return `${n(x * near)} ${n(y * cos * near)}`;
  };
  return layers.map((l) => ({ ...l, d: l.d.split(/(?=M)/).map((piece) => `M${outline(piece).map(seen).join('L')}Z`).join('') }));
}
const upOf = kept((l: Look) => tip(flatOf(l), true));
const downOf = kept((l: Look) => tip(flatOf(l), false));
/** A plane from above, tipped by its climb. */
export const aboveOf = (l: Look, climb?: Climb | null): Layer[] => (climb === 'climb' ? upOf : climb === 'descend' ? downOf : flatOf)(l);

const whole = (layers: Layer[]) => layers.map((p) => p.d).join('');
const flatOutline = kept((l: Look) => whole(flatOf(l)));
const upOutline = kept((l: Look) => whole(upOf(l)));
const downOutline = kept((l: Look) => whole(downOf(l)));
/** The whole shape from above as one path, for the edge round it. */
export const outlineOf = (l: Look, climb?: Climb | null): string => (climb === 'climb' ? upOutline : climb === 'descend' ? downOutline : flatOutline)(l);

/** The guide's key to the planes: every kind from above and from the side, with its word. */
export function planeMarks(): string {
  const ROW = 46;
  const COL = 180;
  const draw = (layers: Layer[]) => layers.map((l) => (l.line ? `<path d="${l.d}" fill="none" stroke="${l.fill}" stroke-width="${l.line}"/>` : `<path d="${l.d}" fill="${l.fill}"/>`)).join('');
  const cells = KINDS.map((kind, i) => {
    const x = (i % 2) * COL;
    const y = Math.floor(i / 2) * ROW;
    const look = { kind, airline: '' };
    return (
      `<g transform="translate(${x + 16} ${y + 23}) scale(0.26)">${draw(aboveOf(look))}</g>` +
      `<g transform="translate(${x + 60} ${y + 36}) scale(0.5)">${draw(sideOf(look))}</g>` +
      `<text x="${x + 92}" y="${y + 33}">${KIND_WORD[kind]}</text>`
    );
  });
  return `<svg viewBox="0 0 ${2 * COL} ${Math.ceil(KINDS.length / 2) * ROW}" xmlns="http://www.w3.org/2000/svg" font-size="10" fill="currentColor">${cells.join('')}</svg>`;
}
