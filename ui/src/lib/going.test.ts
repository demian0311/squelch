import { describe, expect, it } from 'vitest';
import { etaMs, etaWord, goingTo, goingWord, portOf } from './going';

const NOW = Date.UTC(2026, 11, 29, 13, 45);
const at = { lat: 25.8223, lon: -77.9365, destination: 'US PCN', eta: [12, 30, 10, 0] as [number, number, number, number] };

describe('portOf', () => {
  it('reads what crews typed, from the owner\'s log of 2026-12-23 to 29', () => {
    const names: Record<string, string> = {
      'US PCV': 'Port Canaveral', USPCV: 'Port Canaveral', 'US PCN': 'Port Canaveral', CANAVERAL: 'Port Canaveral', 'US^CAPE>CANAVERAL': 'Port Canaveral', 'PORT CANAVERAL, USA': 'Port Canaveral',
      'BS PCC': 'CocoCay', 'BS COC': 'CocoCay', BSNAS: 'Nassau', DOPOP: 'Puerto Plata', 'PUERTO PLATA, DR': 'Puerto Plata',
      'PR SJU': 'San Juan', 'SJU,PR': 'San Juan', 'US SJU': 'San Juan', 'SAN JUAN PR': 'San Juan', 'SAN JUAN, PR': 'San Juan', 'CATANO SAN JUAN.': 'San Juan', 'USCHT > PRSJU': 'San Juan',
      'SXPHI > USMIA': 'Miami', 'FT LAUDERDALE': 'Port Everglades', 'BALTIMORE MD': 'Baltimore', 'VI CZB': 'Cruz Bay, St John',
    };
    for (const [typed, name] of Object.entries(names)) expect([typed, portOf(typed)?.name]).toEqual([typed, name]);
    for (const typed of ['SXPHI', 'SX PHI', 'SXM', 'ANPHI', 'PHILLIPSBURG', 'PHILIPSBURG', 'SX-ST MAARTEN', 'ST.MAARTEN', 'VG VIJ > SX PHI', 'BBBGI > SXPHI']) expect([typed, portOf(typed)?.name]).toEqual([typed, 'Philipsburg, St Maarten']);
  });
  it('says nothing for what it does not know, and for names many ports share', () => {
    for (const typed of [null, '', '>', '123', 'BVI', 'MTMLA', 'PCV>LZ', 'PORTLAND', 'PORTLAND OR', 'KINGSTON', 'FISHING']) expect([typed, portOf(typed)]).toEqual([typed, null]);
  });
});

describe('the arrival a ship sent', () => {
  it('has no year: it is the nearest, and none once it has passed', () => {
    expect(etaMs(at.eta, NOW)).toBe(Date.UTC(2026, 11, 30, 10));
    expect(etaMs([1, 9, 17, 0], NOW)).toBe(Date.UTC(2027, 0, 9, 17));
    expect(etaMs([12, 19, 22, 0], NOW)).toBeNull();
    expect(etaMs([12, 30, 10, 0], Date.UTC(2027, 0, 2))).toBeNull();
    expect(etaMs(null, NOW)).toBeNull();
    expect(etaMs(undefined, NOW)).toBeNull();
  });
  it('is a weekday and a time within the week, else a date', () => {
    expect(etaWord(NOW + 3600_000, NOW)).toMatch(/\d:\d\d/);
    expect(etaWord(Date.UTC(2027, 0, 9, 17), NOW)).not.toMatch(/:/);
  });
});

describe('goingTo', () => {
  it('has the port, how far, and when', () => {
    const g = goingTo(at, NOW)!;
    expect([g.port.name, Math.round(g.km / 10) * 10, g.eta]).toEqual(['Port Canaveral', 390, Date.UTC(2026, 11, 30, 10)]);
    expect(goingWord(at, NOW)).toMatch(/^Port Canaveral, /);
  });
  it('is nothing in the port, without a position, or for a port it cannot be', () => {
    expect(goingTo({ ...at, destination: 'BS PCC' }, NOW)).toBeNull();
    expect(goingTo({ ...at, lat: null }, NOW)).toBeNull();
    expect(goingTo({ ...at, lat: 37.5, lon: -1, destination: 'CARTAGENA' }, NOW)).toBeNull();
    expect(goingTo({ ...at, eta: [12, 29, 15, 0] }, NOW)).toBeNull();
    expect(goingWord({ ...at, destination: 'BVI' }, NOW)).toBe('BVI');
    expect(goingWord({ ...at, eta: [12, 28, 0, 0] }, NOW)).toBe('Port Canaveral');
  });
});
