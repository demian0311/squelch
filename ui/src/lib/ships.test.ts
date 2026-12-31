import { describe, expect, it } from 'vitest';
import type { Ship } from './api';
import { toKm } from './terrain';
import { niceName, lastSeen, aboardNow, TRUST_MS, ANSWER_MS, reanchored, refusedNow, flagOf, frameAhead, frameShips, SHIP_LOW, shipUp, turned, infoFacts, shipLinks, withListed, isStation, kindWord, rowGroups, tapeWord, PLACE_MS, placeAge, placeAgeWord, placeDue, toPlace, shipPlace, mineKept, withMine, MEASURE_MS } from './ships';
import { kmBetween } from './repeaters';
import { ahead, bearing, closeShips, CLOSE_TITLE, comingBy, noticeOf, noticeWord, passOf, passWord, passWords, FAMILIES, FAMILY_COLOUR, FAMILY_WORD, guessOwn, MINE_GONE_MS, mineStands, ownShip, measureFrom, NO_SHIPS, SHIPS_CENTRE_HZ, shipsSay, shipFamily, shipName, shipRows, sizeStep, statusWord } from './ships';

const ship = (o: Partial<Ship> = {}): Ship => ({
  mmsi: 1, name: null, callsign: null, ship_type: null, length_m: null, beam_m: null, destination: null, draught: null, status: null,
  lat: 20.5, lon: -87, speed: null, course: null, heading: null, class_b: false, first_ms: 0, last_ms: 300_000, pos_ms: 0, messages: 10, power_db: -40, channel: 'A', ...o,
});

describe('shipFamily', () => {
  it('maps the AIS ranges', () => {
    expect(shipFamily(60)).toBe('passenger');
    expect(shipFamily(69)).toBe('passenger');
    expect(shipFamily(40)).toBe('fast');
    expect(shipFamily(49)).toBe('fast');
    expect(shipFamily(70)).toBe('cargo');
    expect(shipFamily(89)).toBe('tanker');
    expect(shipFamily(80)).toBe('tanker');
    expect(shipFamily(36)).toBe('sail');
    expect(shipFamily(37)).toBe('motor');
    expect(shipFamily(30)).toBe('fishing');
    expect([31, 32, 52].map(shipFamily)).toEqual(['tug', 'tug', 'tug']);
    expect([35, 51, 55].map(shipFamily)).toEqual(['patrol', 'patrol', 'patrol']);
    expect([50, 53].map(shipFamily)).toEqual(['service', 'service']);
    expect([33, 90].map(shipFamily)).toEqual(['other', 'other']);
    expect(shipFamily(null)).toBe('unknown');
  });
  it('has a word and a colour for each family', () => {
    for (const f of FAMILIES) {
      expect(FAMILY_WORD[f]).toBeTruthy();
      expect(FAMILY_COLOUR[f]).toBeTruthy();
    }
    expect(FAMILY_WORD.unknown).toBe('Not said yet');
  });
});

describe('sizeStep', () => {
  it('has three steps', () => {
    expect(sizeStep(null)).toBe(0);
    expect(sizeStep(12)).toBe(0);
    expect(sizeStep(30)).toBe(1);
    expect(sizeStep(149)).toBe(1);
    expect(sizeStep(150)).toBe(2);
    expect(sizeStep(300)).toBe(2);
  });
});

describe('distance and bearing', () => {
  it('measures one degree of latitude', () => {
    expect(kmBetween({ lat: 20, lon: -87 }, { lat: 21, lon: -87 })).toBeCloseTo(111.2, 0);
  });
  it('gives compass bearings', () => {
    const a = { lat: 20, lon: -87 };
    expect(bearing(a, { lat: 21, lon: -87 })).toBeCloseTo(0, 3);
    expect(bearing(a, { lat: 20, lon: -86 })).toBeCloseTo(90, 0);
    expect(bearing(a, { lat: 19, lon: -87 })).toBeCloseTo(180, 3);
    expect(bearing(a, { lat: 20, lon: -88 })).toBeCloseTo(270, 0);
  });
});

describe('ahead', () => {
  it('goes north at 6 kn for 10 minutes: one nautical mile', () => {
    const p = ahead(ship({ speed: 6, course: 0 }), 10)!;
    expect(p.lon).toBeCloseTo(-87, 5);
    expect(kmBetween({ lat: 20.5, lon: -87 }, p)).toBeCloseTo(1.852, 2);
    expect(p.lat).toBeGreaterThan(20.5);
  });
  it('goes east on course 90', () => {
    const p = ahead(ship({ speed: 12, course: 90 }), 10)!;
    expect(p.lon).toBeGreaterThan(-87);
    expect(p.lat).toBeCloseTo(20.5, 2);
  });
  it('is none when slow, unknown or without a position', () => {
    expect(ahead(ship({ speed: 0.4, course: 0 }), 10)).toBeNull();
    expect(ahead(ship({ speed: null, course: 0 }), 10)).toBeNull();
    expect(ahead(ship({ speed: 5, course: null, heading: null }), 10)).toBeNull();
    expect(ahead(ship({ speed: 5, course: 0, lat: null }), 10)).toBeNull();
  });
  it('falls back to the heading when there is no course', () => {
    expect(ahead(ship({ speed: 5, course: null, heading: 90 }), 10)!.lon).toBeGreaterThan(-87);
  });
});

describe('refusedNow', () => {
  it('forgets "Not my ship" after ANSWER_MS', () => {
    const refused = [{ mmsi: 1, ms: 0 }, { mmsi: 2, ms: 1000 }];
    expect([...refusedNow(refused, ANSWER_MS - 1)]).toEqual([1, 2]);
    expect([...refusedNow(refused, ANSWER_MS)]).toEqual([2]);
  });
});

describe('guessOwn', () => {
  const now = 400_000;
  it('picks the only candidate', () => {
    expect(guessOwn([ship({ mmsi: 7 })], new Set(), now)?.mmsi).toBe(7);
  });
  it('needs 6 dB over the next', () => {
    const a = ship({ mmsi: 1, power_db: -30 });
    expect(guessOwn([a, ship({ mmsi: 2, power_db: -35 })], new Set(), now)).toBeNull();
    expect(guessOwn([a, ship({ mmsi: 2, power_db: -36 })], new Set(), now)?.mmsi).toBe(1);
  });
  it('skips ships heard under 2 minutes, silent for 2, without a position, or refused', () => {
    expect(guessOwn([ship({ first_ms: 250_000, last_ms: 300_000 })], new Set(), now)).toBeNull();
    expect(guessOwn([ship({ last_ms: 200_000 })], new Set(), now)).toBeNull();
    expect(guessOwn([ship({ lat: null })], new Set(), now)).toBeNull();
    expect(guessOwn([ship({ mmsi: 3 })], new Set([3]), now)).toBeNull();
  });
  it('does not count time on another band as silence', () => {
    const own = ship({ mmsi: 1, power_db: -20, away_ms: 600_000 });
    const back = 1_000_000;
    expect(guessOwn([own], new Set(), back)?.mmsi).toBe(1);
    // the first ship heard after coming back does not win while the loud one has yet to speak
    expect(guessOwn([own, ship({ mmsi: 2, power_db: -40, last_ms: back })], new Set(), back)?.mmsi).toBe(1);
    expect(guessOwn([{ ...own, away_ms: 0 }], new Set(), back)).toBeNull();
  });
  it('keeps a moored ship that reports every 3 minutes beside a chatty tug', () => {
    const moored = ship({ mmsi: 1, power_db: -20, status: 5, speed: 0, first_ms: 0, last_ms: now - 170_000 });
    const tug = ship({ mmsi: 2, power_db: -40, status: 0, speed: 8, first_ms: 0, last_ms: now });
    expect(guessOwn([moored, tug], new Set(), now)?.mmsi).toBe(1);
    expect(guessOwn([{ ...moored, last_ms: now - 220_000 }, tug], new Set(), now)?.mmsi).toBe(2);
    expect(guessOwn([{ ...moored, status: 0, speed: 12 }, tug], new Set(), now)?.mmsi).toBe(2);
  });
  it('moves to the next after "Not my ship"', () => {
    const list = [ship({ mmsi: 1, power_db: -20 }), ship({ mmsi: 2, power_db: -40 })];
    expect(guessOwn(list, new Set([1]), now)?.mmsi).toBe(2);
  });
  it('is ruled out by a ship nearly as loud that was only just heard, or has no position', () => {
    const a = ship({ mmsi: 1, power_db: -30 });
    expect(guessOwn([a, ship({ mmsi: 2, power_db: -32, first_ms: now, last_ms: now })], new Set(), now)).toBeNull();
    expect(guessOwn([a, ship({ mmsi: 2, power_db: -32, lat: null, lon: null })], new Set(), now)).toBeNull();
    expect(guessOwn([a, ship({ mmsi: 2, power_db: -40, first_ms: now, last_ms: now })], new Set(), now)?.mmsi).toBe(1);
  });
  it('is null with no ships', () => {
    expect(guessOwn([], new Set(), now)).toBeNull();
  });
});

describe('ownShip', () => {
  const now = 400_000;
  const mine = ship({ mmsi: 1, power_db: -30 });
  const louder = ship({ mmsi: 2, power_db: -10 });
  it('keeps the ship the user said is theirs, however loud the others are', () => {
    expect(ownShip([mine, louder], 1, new Set(), now)?.mmsi).toBe(1);
    expect(ownShip([mine, louder], null, new Set(), now)?.mmsi).toBe(2);
  });
  it('guesses again when that ship is not in the list', () => {
    expect(ownShip([louder], 1, new Set(), now)?.mmsi).toBe(2);
  });
  it('forgets it after MINE_GONE_MS out of the list', () => {
    expect(mineStands(0, MINE_GONE_MS - 1)).toBe(true);
    expect(mineStands(0, MINE_GONE_MS)).toBe(false);
  });
});

describe('shipRows', () => {
  const own = ship({ mmsi: 1, lat: 20.5, lon: -87 });
  const list = [
    own,
    ship({ mmsi: 2, name: 'Far', lat: 21, lon: -87 }),
    ship({ mmsi: 3, name: 'Near', lat: 20.51, lon: -87 }),
    ship({ mmsi: 4, name: 'Zed', lat: null, lon: null }),
    ship({ mmsi: 5, name: 'Alpha', lat: null, lon: null }),
  ];
  it('sorts nearest first from the own ship, positionless last by name, own excluded', () => {
    const r = shipRows(list, own, null, 0);
    expect(r.map((x) => x.ship.mmsi)).toEqual([3, 2, 5, 4]);
    expect(r[0].bearing).toBeCloseTo(0, 1);
    expect(r[0].km).toBeGreaterThan(0);
    expect(r[2].km).toBeNull();
  });
  it('measures from the site without an own ship', () => {
    const r = shipRows(list, null, { lat: 21, lon: -87 }, 0);
    expect(r.map((x) => x.ship.mmsi).slice(0, 3)).toEqual([2, 3, 1]);
  });
  it('has no distances without any place to measure from', () => {
    expect(shipRows(list, null, null, 0).every((x) => x.km === null)).toBe(true);
  });
});

describe('closeShips', () => {
  const own = ship({ mmsi: 1, speed: 18 });
  // 0.05 degrees of latitude is 3.5 miles, 0.1 is 6.9
  const near = (o: Partial<Ship>) => ship({ lat: 20.55, speed: 14, ...o });
  const at = (me: Ship | null, ...others: Ship[]) => [...closeShips(shipRows(others, me, null, 0), me, 0).keys()];
  it('takes ships within 5 miles, not farther ones', () => {
    expect(at(own, near({ mmsi: 2 }), near({ mmsi: 3, lat: 20.6 }), near({ mmsi: 4, lat: null }))).toEqual([2]);
  });
  it('leaves out ships at anchor or moored, and still ones while you lie still', () => {
    const still = [near({ mmsi: 2, speed: 0 }), near({ mmsi: 3, speed: 0, status: 1 }), near({ mmsi: 4, speed: 0, status: 5 })];
    expect(at(own, ...still)).toEqual([2]);
    expect(at({ ...own, speed: 0 }, ...still, near({ mmsi: 5 }))).toEqual([5]);
  });
  it('has none without your ship, or from an old position', () => {
    const other = near({ mmsi: 2, pos_ms: 600_000 });
    const from = (me: Ship | null, o: Ship) => closeShips(shipRows([o], me, null, 600_000), me, 600_000).size;
    expect(from(null, other)).toBe(0);
    expect(from(own, other)).toBe(0);
    expect(from({ ...own, pos_ms: 600_000 }, { ...other, pos_ms: 0 })).toBe(0);
    expect(from({ ...own, pos_ms: 600_000 }, other)).toBe(1);
  });
  it('lists them first, and only once', () => {
    const rows = shipRows([near({ mmsi: 2 }), near({ mmsi: 3, lat: 20.6 })], own, null, 0);
    expect(rowGroups(rows, closeShips(rows, own, 0)).map((g) => [g.title, g.rows.map((r) => r.ship.mmsi)])).toEqual([[CLOSE_TITLE, [2]], ['Moving', [3]]]);
  });
});

describe('how ships pass', () => {
  // at the equator, where a minute of either is a nautical mile; both 12 kn
  const own = ship({ mmsi: 1, lat: 0, lon: 0, speed: 12, course: 0 });
  const nm = 1.852;
  it('meets one coming the other way, a mile to the side', () => {
    const p = passOf(own, ship({ mmsi: 2, lat: 4 / 60, lon: 1 / 60, speed: 12, course: 180 }), 0)!;
    expect(p.min).toBeCloseTo(10, 1);
    expect(p.km).toBeCloseTo(nm, 1);
    expect(passWord(p, true)).toBe('Passes 1.2 mi away in 10 min');
  });
  it('meets one that crosses', () => {
    const p = passOf(own, ship({ mmsi: 2, lat: 2 / 60, lon: 2 / 60, speed: 12, course: 270 }), 0)!;
    expect(p.min).toBeCloseTo(10, 1);
    expect(passWord(p, true)).toBe('Passes under 0.2 mi away in 10 min');
  });
  it('moves both on to now, each from its own last position', () => {
    // a minute old, so 0.2 nm farther on
    const p = passOf({ ...own, pos_ms: 60_000 }, ship({ mmsi: 2, lat: 4 / 60, lon: 1 / 60, speed: 12, course: 180 }), 60_000)!;
    expect(p.min).toBeCloseTo(9.5, 1);
  });
  it('works across the date line', () => {
    const p = passOf({ ...own, lon: 179.99 }, ship({ mmsi: 2, lat: 4 / 60, lon: -179.99, speed: 12, course: 180 }), 0)!;
    expect(p.km).toBeCloseTo(2.2, 1);
  });
  it('cannot tell without a speed or direction, from an old position, or for two that keep pace', () => {
    const o = ship({ mmsi: 2, lat: 0.05, speed: 12, course: 180, lon: 0 });
    expect(passOf(own, { ...o, speed: null }, 0)).toBeNull();
    expect(passOf(own, { ...o, course: null }, 0)).toBeNull();
    expect(passOf(own, o, 600_000)).toBeNull();
    expect(passOf(own, { ...o, course: 0 }, 0)).toBeNull();
  });
  it('says only what is near and soon', () => {
    expect(passWord({ km: 1, min: 31 }, true)).toBeNull();
    expect(passWord({ km: 9, min: 5 }, true)).toBeNull();
    expect(passWord({ km: 1, min: 0.2 }, true)).toBe('Nearest now');
    expect(passWord({ km: 1, min: -5 }, true)).toBe('Moving away');
    expect(passWord({ km: 1, min: -5 }, false)).toBeNull();
  });
  it('says nothing of a moored ship, and nothing without yours', () => {
    const o = ship({ mmsi: 2, lat: 0.05, lon: 0, speed: 0, status: 5 });
    const say = (me: Ship | null, s: Ship) => passWords(shipRows([s], me, null, 0), me, new Map(), 0).size;
    expect([say(own, o), say(own, { ...o, status: 0 }), say(null, { ...o, status: 0 })]).toEqual([0, 1, 0]);
  });
});

describe('the notice of a pass', () => {
  const own = ship({ mmsi: 999_000_101, lat: 0, lon: 0, speed: 12, course: 0 });
  // meets yours in 2.5 minutes for each mile of `nm`
  const meets = (mmsi: number, nm: number, o: Partial<Ship> = {}) => ship({ mmsi, lat: nm / 60, lon: 1 / 60, speed: 12, course: 180, ...o });
  it('finds the ships that will pass close, soonest first', () => {
    const list = [own, meets(999_000_102, 6), meets(999_000_103, 2), meets(999_000_104, 2, { lon: 0.2 }), meets(999_000_105, 14), meets(999_000_106, -2), meets(999_000_107, 2, { speed: 0, status: 5 }), meets(3_660_001, 2)];
    expect(comingBy(list, own, 0).map((c) => c.ship.mmsi)).toEqual([999_000_103, 999_000_102]);
    expect(comingBy(list, null, 0)).toEqual([]);
  });
  it('tells one within 10 minutes, until it has passed or is put away', () => {
    const list = comingBy([meets(999_000_102, 6)], own, 0);
    const at = (min: number, hidden = new Map<number, number>()) => noticeOf(list, hidden, min * 60_000)?.ship.mmsi ?? null;
    expect([at(4), at(6), at(15), at(16)]).toEqual([null, 999_000_102, 999_000_102, null]);
    expect(at(6, new Map([[999_000_102, 5.5 * 60_000]]))).toBeNull();
  });
  it('is less sure once the ships are not heard', () => {
    const [c] = comingBy([meets(999_000_103, 2)], own, 0);
    expect(noticeWord(c, true, 0)).toBe('passes 1.2 mi away in 5 min');
    expect(noticeWord(c, false, 60_000)).toBe('should pass 1.2 mi away in 4 min');
    expect(noticeWord(c, false, 300_000)).toBe('should pass 1.2 mi away about now');
  });
});

describe('words', () => {
  it('names the status codes', () => {
    expect(statusWord(0)).toBe('Under way');
    expect(statusWord(1)).toBe('At anchor');
    expect(statusWord(5)).toBe('Moored');
    expect(statusWord(7)).toBe('Fishing');
    expect(statusWord(8)).toBe('Sailing');
    expect(statusWord(15)).toBeNull();
    expect(statusWord(null)).toBeNull();
  });
  it('names a ship', () => {
    expect(shipName({ name: 'CORAL TIDE', mmsi: 1 })).toBe('Coral Tide');
    expect(shipName({ name: null, mmsi: 999000107 })).toBe('MMSI 999000107');
    expect(shipName({ name: '  ', mmsi: 5 })).toBe('MMSI 5');
  });
});

describe('niceName', () => {
  it('puts a name sent in capitals into words, and leaves short forms and numerals', () => {
    const names = {
      'HARMONY OF THE SEAS': 'Harmony of the Seas', 'MSC SEASIDE': 'MSC Seaside', 'SAINT ELMO II': 'Saint Elmo II', 'CMA CGM MARCO POLO': 'CMA CGM Marco Polo',
      'USNS COMFORT': 'USNS Comfort', "O'HARA": "O'Hara", "MOTHER'S PRIDE": "Mother's Pride", "I'LL BE BACK": "I'll Be Back", 'ST. JOHN': 'St. John', 'THE PEARL': 'The Pearl',
      'M/V ALL-IN': 'M/V All-In', 'ALLISON MCALLISTER': 'Allison McAllister', 'PILOT BOAT 3A': 'Pilot Boat 3A', 'Harbor Express': 'Harbor Express', 'ÉTOILE  DU NORD': 'Étoile du Nord',
    };
    for (const [sent, shown] of Object.entries(names)) expect(niceName(sent)).toBe(shown);
  });
});

describe('shipsSay', () => {
  it('says what the screen is doing', () => {
    expect(shipsSay([], [])).toBe('');
    expect(shipsSay([], [161_975_000])).toBe('Listening for ships (AIS)');
    expect(shipsSay([ship({ mmsi: 999_000_101 })], [161_975_000])).toBe('Listening for ships (AIS) · 1 heard');
    expect(shipsSay([ship({ mmsi: 999_000_101 }), ship({ mmsi: 999_000_102 })], [161_975_000])).toBe('Listening for ships (AIS) · 2 heard');
  });
  it('has a stable empty list and the capture centre', () => {
    expect(NO_SHIPS).toEqual([]);
    expect(SHIPS_CENTRE_HZ).toBe(161_800_000);
  });
});

describe('measureFrom', () => {
  const home = { lat: 39.7, lon: -105.0 };
  const off = ship({ mmsi: 2, lat: 20.5, lon: -86.9 });
  it('uses the own ship first', () => {
    const own = ship({ mmsi: 1, lat: 20.4, lon: -86.95 });
    expect(measureFrom([own, off], own, home)).toEqual({ lat: 20.4, lon: -86.95 });
  });
  it('uses the site while a ship is near it, or before any has a position', () => {
    expect(measureFrom([ship({ mmsi: 3, lat: 39.9, lon: -105.1 })], null, home)).toEqual(home);
    expect(measureFrom([ship({ mmsi: 4, lat: null, lon: null })], null, home)).toEqual(home);
  });
  it('drops the site when every ship is far from it: on a cruise', () => {
    expect(measureFrom([off], null, home)).toBeNull();
    expect(shipRows([off], null, home, 0)[0].km).toBeNull();
  });
});

describe('tapeWord', () => {
  it('says the cost, the size so far, the limit and where it went', () => {
    expect(tapeWord(null, null)).toBe('1.4 GB an hour');
    expect(tapeWord({ path: '/x/a.cs16', bytes: 314_000_000, full: false }, null)).toBe('Recording the signal · 314 MB');
    expect(tapeWord({ path: '/x/a.cs16', bytes: 4e9, full: true }, null)).toBe('Recording stopped at 4.0 GB, the limit');
    expect(tapeWord(null, '/Users/me/Library/Application Support/squelch/ships/ais-2026-12-19T120000Z-162.000MHz-96k.cs16')).toBe('Saved ais-2026-12-19T120000Z-162.000MHz-96k.cs16');
  });
});

describe('what an MMSI tells', () => {
  it('names the flag', () => {
    expect(flagOf(367_000_001)).toBe('US');
    expect(flagOf(244_000_001)).toBe('Netherlands');
    expect(flagOf(311_000_001)).toBe('Bahamas');
    expect(flagOf(999_000_101)).toBeNull();
    expect(shipName(ship({ mmsi: 367_000_001 }))).toBe('US ship');
  });
  it('tells a shore station, which is no ship', () => {
    expect(isStation(3_660_001)).toBe(true);
    expect(isStation(367_000_001)).toBe(false);
    expect(shipsSay([ship({ mmsi: 3_660_001 }), ship({ mmsi: 367_000_001 })], [161_975_000])).toBe('Listening for ships (AIS) · 1 heard');
  });
});

describe('kindWord', () => {
  it('names working ships, else the family, and nothing before the ship says', () => {
    expect([52, 32, 55, 70, 99, null].map(kindWord)).toEqual(['Tug', 'Towing', 'Law enforcement', 'Cargo', 'Other', null]);
  });
});

describe('rowGroups', () => {
  it('splits moving, still and unplaced, and leaves out the empty', () => {
    const rows = shipRows([ship({ mmsi: 1, speed: 6 }), ship({ mmsi: 2, speed: 0 }), ship({ mmsi: 3, lat: null, lon: null })], null, null, 0);
    expect(rowGroups(rows).map((g) => [g.title, g.rows.map((r) => r.ship.mmsi)])).toEqual([['Moving', [1]], ['Not moving', [2]], ['No position yet', [3]]]);
    expect(rowGroups(rows.slice(0, 1))).toHaveLength(1);
  });
});

describe('frameShips', () => {
  const lim = { nearestKm: 0.2, widestKm: 400 };
  const quay = [{ x: -1.6, y: -1.2 }, { x: -1.4, y: -0.9 }, { x: -1, y: -0.8 }, { x: -0.8, y: -0.6 }];
  const shows = (v: { x: number; y: number; halfKm: number }, p: { x: number; y: number }) => Math.abs(p.x - v.x) < v.halfKm && Math.abs(p.y - v.y) < v.halfKm;
  it('frames a harbour closely, away from the site', () => {
    const v = frameShips(quay, 1, lim);
    expect(v.halfKm).toBeLessThan(1);
    expect(quay.every((p) => shows(v, p))).toBe(true);
  });
  it('is not widened by one ship far out', () => {
    expect(frameShips([...quay, { x: 30, y: 5 }], 1, lim).halfKm).toBeLessThan(1);
  });
  it('shows every ship when they are spread out at sea, and always your own', () => {
    const sea = [{ x: 0, y: 0 }, { x: 15, y: 4 }, { x: -12, y: 9 }, { x: 6, y: -18 }];
    expect(sea.every((p) => shows(frameShips(sea, 1, lim), p))).toBe(true);
    expect(shows(frameShips(quay, 1, lim, { x: 9, y: 9 }), { x: 9, y: 9 })).toBe(true);
  });
  it('stands still while ships move a little', () => {
    const v = frameShips(quay, 1.3, lim);
    expect(frameShips(quay.map((p) => ({ x: p.x + 0.002, y: p.y })), 1.3, lim)).toEqual(v);
  });
});

describe('reanchored', () => {
  const site = { lat: 28.4, lon: -80.6, up: 0 };
  const ship = { lat: 28.6, lon: -80.1 };
  const at = (o: { lat: number; lon: number; up: number }, lon: number, lat: number) => {
    const [x, y] = toKm(o, lon, lat);
    return turned({ x, y }, o.up);
  };
  it('keeps the marked ship in the middle, north up and turned', () => {
    for (const up of [0, 115]) {
      const v = reanchored({ ...at(site, ship.lon, ship.lat), halfKm: 5 }, site, { ...ship, up }, 1, []);
      expect(v.x).toBeCloseTo(0);
      expect(v.y).toBeCloseTo(0);
      expect(v.halfKm).toBe(5);
    }
  });
  it('turns round the marked ship when it is in view, both ways', () => {
    const now = { ...ship, up: 115 };
    const s = at(site, ship.lon, ship.lat);
    const v = { x: s.x - 3, y: s.y + 2, halfKm: 5 };
    const w = reanchored(v, site, now, 1, [{ lat: 0, lon: 0 }, ship]);
    expect(w.x).toBeCloseTo(-3);
    expect(w.y).toBeCloseTo(2);
    const back = reanchored(w, now, site, 1, [{ lat: 0, lon: 0 }, ship]);
    expect(back.x).toBeCloseTo(v.x);
    expect(back.y).toBeCloseTo(v.y);
  });
  it('keeps another place, and goes back', () => {
    const now = { ...ship, up: 115 };
    const v = { ...at(site, -80.3, 28.5), halfKm: 5 };
    const w = reanchored(v, site, now, 1, []);
    const place = at(now, -80.3, 28.5);
    expect(w.x).toBeCloseTo(place.x);
    expect(w.y).toBeCloseTo(place.y);
    const back = reanchored(w, now, site, 1, []);
    expect(back.x).toBeCloseTo(v.x);
    expect(back.y).toBeCloseTo(v.y);
  });
});

describe('the map turned with your ship', () => {
  const lim = { nearestKm: 0.2, widestKm: 400 };
  it('takes the bow, the course when no heading is sent, else the last direction', () => {
    expect(shipUp(ship({ speed: 17.1, course: 124.5, heading: 115 }), null)).toBe(115);
    expect(shipUp(ship({ speed: 20, course: 113.4, heading: null }), null)).toBe(113);
    expect(shipUp(ship({ speed: 0.1, course: 254, heading: 217 }), 113)).toBe(217);
    expect(shipUp(ship({ speed: 1, course: 80, heading: null }), 113)).toBe(80);
    expect(shipUp(ship({ speed: 0, course: 80, heading: null }), 113)).toBe(113);
    expect(shipUp(ship({ speed: 0, course: 80, heading: null }), null)).toBeNull();
    expect(shipUp(ship({ speed: 9, course: 359.8 }), null)).toBe(0);
  });
  it('puts what lies on the course at the top, and turns back', () => {
    const east = turned({ x: 10, y: 0 }, 90);
    expect(east.x).toBeCloseTo(0);
    expect(east.y).toBeCloseTo(-10);
    const back = turned(turned({ x: 3, y: 4 }, 113), -113);
    expect(back.x).toBeCloseTo(3);
    expect(back.y).toBeCloseTo(4);
  });
  it('keeps your ship low and the ships behind it in view', () => {
    const own = { x: 0, y: 0 };
    const alone = frameAhead([own], 1.5, lim, own);
    expect((own.y - alone.y) / alone.halfKm).toBeCloseTo(SHIP_LOW);
    const pts = [own, { x: 3, y: 12 }, { x: -4, y: -9 }];
    const v = frameAhead(pts, 1.5, lim, own);
    expect(pts.every((p) => Math.abs(p.y - v.y) <= v.halfKm && Math.abs(p.x - v.x) <= v.halfKm * 1.5)).toBe(true);
  });
});

describe('what public sources add', () => {
  const info = { known: true, name: 'Coral Tide', about: '', kind: 'cruise ship', owner: 'Tide Lines', operator: 'Tide Lines', since: '2009', imo: '', page: 'https://en.wikipedia.org/wiki/X', photo: null, credit: '', photo_page: '' };

  it('names a ship from its licence only until it sends a name', () => {
    const [a, b, c] = [ship({ mmsi: 367_000_001, name: null }), ship({ mmsi: 367_000_002, name: 'SENT' }), ship({ mmsi: 367_000_003, name: null })];
    const out = withListed([a, b, c], { '367000001': 'LICENSED', '367000002': 'OTHER' });
    expect(out.map(shipName)).toEqual(['Licensed', 'Sent', 'US ship']);
    expect(out[1]).toBe(b);
    expect(out[2]).toBe(c);
  });
  it('says an owner that runs the ship once and leaves out what is not known', () => {
    expect(infoFacts(info)).toEqual([['Type', 'cruise ship'], ['Owner', 'Tide Lines'], ['In service', 'since 2009']]);
    expect(infoFacts({ ...info, about: 'Cruise ship built in 2009' }).map(([k]) => k)).toEqual(['Owner', 'In service']);
    expect(infoFacts({ ...info, kind: 'ship' }).map(([k]) => k)).toEqual(['Owner', 'In service']);
    expect(infoFacts({ ...info, known: false })).toEqual([]);
    expect(infoFacts(null)).toEqual([]);
  });
  it('links to the article it has, and to nothing for a made-up ship', () => {
    expect(shipLinks(367_000_001, info).map((l) => l.label)).toEqual(['Wikipedia', 'VesselFinder']);
    expect(shipLinks(367_000_001, null).map((l) => l.label)).toEqual(['VesselFinder']);
    expect(shipLinks(999_000_101, null)).toEqual([]);
  });
});

describe('aboardNow', () => {
  const ship = { mmsi: 1, name: 'EVER SO', lat: 22, lon: -71, speed: 20, course: 90, heading: 90, status: 0, pos_ms: 1000 } as Ship;
  it('is trusted for half an hour, then stays where it was by then, with its age', () => {
    const last = aboardNow(ship, 1000 + TRUST_MS)!;
    expect(last.trusted).toBe(true);
    expect(last.at.lon).toBeGreaterThan(-71);
    const old = aboardNow(ship, 1000 + 45 * 60_000)!;
    expect(old).toMatchObject({ trusted: false, at: last.at, label: 'Ever So · 45 min ago' });
  });
  it('is only named while fresh, and gone once too old or with no place', () => {
    expect(aboardNow(ship, 2000)!.label).toBe('Ever So');
    expect(aboardNow(ship, 1000 + PLACE_MS + 1)).toBeNull();
    expect(aboardNow({ ...ship, lat: null }, 2000)).toBeNull();
    expect(aboardNow(null, 2000)).toBeNull();
  });
});

describe('shipPlace', () => {
  const at = { lat: 22, lon: -71, speed: 20, course: 90, heading: 90, pos_ms: 1_000_000 };
  it('moves the ship on at its speed and course', () => {
    const p = shipPlace(at, at.pos_ms + 3600_000)!;
    expect(p.lat).toBeCloseTo(22, 2);
    // 20 nm east at 22 degrees north
    expect(p.lon).toBeCloseTo(-71 + 20 / 60 / Math.cos((22 * Math.PI) / 180), 2);
  });
  it('leaves a moored ship where it is and gives up on an old position', () => {
    expect(shipPlace({ ...at, speed: 0 }, at.pos_ms + 3600_000)).toEqual({ lat: 22, lon: -71 });
    expect(shipPlace(at, at.pos_ms + PLACE_MS + 1)).toBeNull();
    expect(shipPlace({ ...at, lat: null }, at.pos_ms)).toBeNull();
  });
});

describe('a ship with no position yet', () => {
  const s = ship({ mmsi: 1, lat: null, lon: null, first_ms: 1_000_000, away_ms: 0 });
  it('is due one for as long as a moored ship waits', () => {
    expect(placeDue(s, s.first_ms + 180_000)).toContain('3 minutes');
    expect(placeDue(s, s.first_ms + 240_000)).toBe('');
    expect(placeDue({ ...s, away_ms: 60_000 }, s.first_ms + 240_000)).not.toBe('');
    expect(placeDue({ ...s, lat: 20 }, s.first_ms)).toBe('');
  });
  it('is looked for in the log only while no ship has a place: yours, else the loudest', () => {
    const loud = { ...s, mmsi: 2, power_db: 0 };
    const weak = { ...s, power_db: -20 };
    expect(toPlace([], null)).toBeNull();
    expect(toPlace([weak, loud], null)).toBe(2);
    expect(toPlace([weak, loud], weak)).toBe(1);
    expect(toPlace([weak, { ...loud, lat: 20, lon: -70 }], weak)).toBeNull();
  });
});

describe('placeAge', () => {
  const at = { lat: 22, lon: -71, speed: 18, status: 0, pos_ms: 1_000_000 };
  const say = (o: Partial<Ship>, min: number) => placeAgeWord(placeAge({ ...at, ...o }, at.pos_ms + min * 60_000)!);
  it('gives only the age while the ship is still heard', () => {
    expect(say({}, 0.5)).toBe('30 s ago');
    expect(placeAge(at, at.pos_ms + 30_000)!.old).toBe(false);
  });
  it('says how far off an old position can be', () => {
    expect(placeAge(at, at.pos_ms + 10 * 60_000)!.driftKm).toBeCloseTo(3 * 1.852, 6);
    expect(say({}, 10)).toBe('10 min ago, within 3.5 mi');
    expect(say({ speed: 60 }, 11)).toBe('11 min ago, within 13 mi');
  });
  it('says when it was last seen as a time of day', () => {
    expect(lastSeen({ pos_ms: new Date(2026, 11, 29, 22, 57).getTime() })).toMatch(/^Last seen (10|22):57/);
  });
  it('gives a ship that stood still, or sent no speed, no distance', () => {
    expect(say({ speed: 0.2 }, 10)).toBe('10 min ago');
    expect(say({ speed: null }, 10)).toBe('10 min ago');
  });
  it('waits longer for a moored ship, which reports every 3 minutes', () => {
    expect(placeAge({ ...at, speed: 0, status: 5 }, at.pos_ms + 3 * 60_000)!.old).toBe(false);
    expect(placeAge(at, at.pos_ms + 3 * 60_000)!.old).toBe(true);
  });
  it('is unsure of a ship that stood still only after MEASURE_MS, of a moving one as soon as it is old', () => {
    const unsure = (o: Partial<Ship>, ms: number) => placeAge({ ...at, ...o }, at.pos_ms + ms)!.unsure;
    expect(unsure({ speed: 0, status: 5 }, 5 * 60_000)).toBe(false);
    expect(unsure({ speed: null, status: 5 }, 5 * 60_000)).toBe(false);
    expect(unsure({ speed: 0, status: 5 }, MEASURE_MS + 1)).toBe(true);
    expect(unsure({}, 60_000)).toBe(false);
    expect(unsure({}, 5 * 60_000)).toBe(true);
    expect(unsure({ speed: null, status: null }, 5 * 60_000)).toBe(true);
  });
  it('is nothing without a position, and never in the future', () => {
    expect(placeAge({ ...at, lat: null }, at.pos_ms)).toBeNull();
    expect(placeAge(at, at.pos_ms - 5000)!.ago).toBe('0 s ago');
  });
});

describe('withMine', () => {
  const last = ship({ mmsi: 1, lat: 22, lon: -71, pos_ms: 1000, speed: 18 });
  const other = ship({ mmsi: 2 });
  it('keeps your ship as last heard once the engine has dropped it', () => {
    expect(withMine([other], last)).toEqual([other, last]);
  });
  it('leaves the list as it is while your ship is in it, or when you named none', () => {
    const list = [other, ship({ mmsi: 1, lat: 23 })];
    expect(withMine(list, last)).toBe(list);
    expect(withMine(list, null)).toBe(list);
  });
  it('keeps the old position until the ship sends a new one', () => {
    const [s] = withMine([ship({ mmsi: 1, name: 'BACK', lat: null, lon: null, last_ms: 9000 })], last);
    expect([s.name, s.last_ms, s.lat, s.pos_ms, s.speed]).toEqual(['BACK', 9000, 22, 1000, 18]);
  });
  it('gives up when the position says nothing any more', () => {
    expect(mineKept(last, 1000 + PLACE_MS - 1)).toBe(true);
    expect(mineKept(last, 1000 + PLACE_MS)).toBe(false);
    expect(mineKept(null, 0)).toBe(false);
  });
  it('measures no distances from an old position', () => {
    expect(shipRows([last, other], last, null, 1000 + MEASURE_MS)[0].km).not.toBeNull();
    expect(shipRows([last, other], last, null, 1001 + MEASURE_MS)[0].km).toBeNull();
  });
});

describe('room round your ship', () => {
  const lim = { nearestKm: 0.2, widestKm: 800 };
  const own = { x: 3, y: -2 };
  const fits = (v: { x: number; y: number; halfKm: number }, aspect: number, r: number) =>
    Math.abs(own.x - v.x) + r <= v.halfKm * aspect && Math.abs(own.y - v.y) + r <= v.halfKm;
  it('fits the circle, in a wide view and a tall one, north up and turned', () => {
    for (const aspect of [0.5, 1, 2.5])
      for (const r of [1.5, 17, 104]) {
        expect(fits(frameShips([own], aspect, lim, own, r), aspect, r)).toBe(true);
        expect(fits(frameAhead([own], aspect, lim, own, r), aspect, r)).toBe(true);
      }
  });
  it('changes nothing with no circle', () => {
    expect(frameShips([own], 1, lim, own, 0)).toEqual(frameShips([own], 1, lim, own));
  });
});
