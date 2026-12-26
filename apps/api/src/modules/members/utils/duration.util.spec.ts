import { describe, expect, it } from 'vitest';

import { addDayDuration } from './duration.util';

const day = (s: string): Date => new Date(`${s}T00:00:00.000Z`);
const iso = (d: Date): string => d.toISOString().slice(0, 10);

describe('addDayDuration', () => {
  it('runs a 1-month plan to the same date next month (26 Dec → 26 Jan, 31 days)', () => {
    expect(iso(addDayDuration(day('2026-12-26'), 1, 'MONTHS'))).toBe('2027-01-26');
  });

  it('adds days, weeks and years on the UTC calendar', () => {
    expect(iso(addDayDuration(day('2026-12-26'), 7, 'DAYS'))).toBe('2027-01-02');
    expect(iso(addDayDuration(day('2026-12-26'), 2, 'WEEKS'))).toBe('2027-01-09');
    expect(iso(addDayDuration(day('2028-02-29'), 1, 'YEARS'))).toBe('2029-03-01');
  });

  it('keeps the result at UTC midnight (a clean date-only value)', () => {
    expect(addDayDuration(day('2026-03-01'), 3, 'MONTHS').toISOString()).toBe('2026-06-01T00:00:00.000Z');
  });
});
