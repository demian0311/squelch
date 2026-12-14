import { describe, expect, it } from 'vitest';
import { rimMarks, rimWord, type RimPoint } from './rim';

const pt = (call: string, city: string, x: number, y: number, power = 1): RimPoint => ({ id: call, hz: 1e6, call, city, x, y, km: Math.hypot(x, y), power });

describe('rim', () => {
  it('folds stations in one direction into one arrow named for their city', () => {
    const marks = rimMarks([pt('WGN', 'Chicago', 1400, -200, 50), pt('WBBM', 'Chicago', 1420, -190, 50), pt('KSL', 'Salt Lake City', -600, -20, 50)], { x: 0, y: 0 }, 600, 400);
    expect(marks.map((m) => m.text)).toEqual(['Chicago · 2', 'KSL Salt Lake City']);
    expect(marks[0].x).toBeCloseTo(590);
    expect(marks[1].x).toBeCloseTo(10);
  });
  it('names a direction for most of its stations and tunes the strongest', () => {
    expect(rimWord([pt('A', 'Omaha', 1, 1), pt('B', 'Lincoln', 1, 1), pt('C', 'Omaha', 1, 1)])).toBe('Omaha · 3');
    const [m] = rimMarks([pt('WEAK', 'X', 100, 0, 1), pt('BIG', 'Y', 100, 1, 50)], { x: 0, y: 0 }, 600, 400);
    expect(m.points[0].call).toBe('BIG');
  });
  it('keeps clear of the corner controls', () => {
    const [m] = rimMarks([pt('A', 'Aaaa', 1000, 0)], { x: 0, y: 0 }, 600, 400, [{ x: 400, y: 180, w: 200, h: 40 }]);
    expect(m.box.y + m.box.h <= 180 || m.box.y >= 220).toBe(true);
  });
  it('keeps pills apart', () => {
    const marks = rimMarks([pt('A', 'Aaaa', 1000, -50), pt('B', 'Bbbb', 1000, 50), pt('C', 'Cccc', 1000, 160)], { x: 0, y: 0 }, 600, 400);
    for (let i = 0; i < marks.length; i++)
      for (let j = i + 1; j < marks.length; j++) {
        const a = marks[i].box;
        const b = marks[j].box;
        expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
      }
  });
});
