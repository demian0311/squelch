import { describe, expect, it } from 'vitest';
import { isDark, sunAltitude, sunAt } from './sun';

// Denver, 2026-12-13: sunset about 16:38 MST (23:38 UTC), sunrise about 07:13 MST (14:13 UTC)
const DENVER = [39.74, -104.99] as const;
const at = (iso: string) => Date.parse(iso);

describe('sun', () => {
  it('stands low at a December noon in Denver', () => {
    const alt = sunAltitude(...DENVER, at('2026-12-13T19:00:00Z'));
    expect(alt).toBeGreaterThan(25);
    expect(alt).toBeLessThan(28);
  });
  it('is dark after sunset and light before it', () => {
    expect(isDark(...DENVER, at('2026-12-13T23:20:00Z'))).toBe(false);
    expect(isDark(...DENVER, at('2026-12-13T23:55:00Z'))).toBe(true);
    expect(isDark(...DENVER, at('2026-12-14T10:00:00Z'))).toBe(true);
    expect(isDark(...DENVER, at('2026-12-14T14:40:00Z'))).toBe(false);
  });
  it('rises in the southeast in December, is south at noon and sets in the southwest', () => {
    const bearing = (iso: string) => sunAt(...DENVER, at(iso)).bearing;
    expect(Math.abs(bearing('2026-12-13T14:15:00Z') - 119)).toBeLessThan(2);
    expect(Math.abs(bearing('2026-12-13T18:54:00Z') - 180)).toBeLessThan(2);
    expect(Math.abs(bearing('2026-12-13T23:35:00Z') - 241)).toBeLessThan(2);
  });
});
