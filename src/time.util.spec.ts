import { describe, expect, it } from 'bun:test';
import { formatDateOnly, rangesOverlap, toMinutes } from './common/utils/time.util';

describe('time.util', () => {
  it('converts HH:mm to minutes', () => {
    expect(toMinutes('07:30')).toBe(450);
    expect(toMinutes('10:30')).toBe(630);
    expect(toMinutes('00:00')).toBe(0);
  });

  it('detects half-open range overlaps', () => {
    expect(rangesOverlap(450, 630, 600, 720)).toBe(true);
    expect(rangesOverlap(450, 630, 630, 720)).toBe(false);
    expect(rangesOverlap(450, 500, 510, 600)).toBe(false);
  });

  it('formats date as YYYY-MM-DD', () => {
    expect(formatDateOnly(new Date('2026-12-16T10:00:00Z'))).toBe('2026-12-16');
  });
});
