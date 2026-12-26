import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { businessDay } from '../../../core/utils/business-time';

/**
 * Self-checkout payments (plan renewal, paying an invoice) are dated with India's calendar day. `new Date()` stored in a
 * DATE column is the UTC day, which is still "yesterday" from 00:00 to 05:30 IST — so "today's collection" showed 0.
 */
describe('member self-checkout payment date', () => {
  afterEach(() => vi.useRealTimers());

  it('both self-checkout payments use businessDay(), not new Date()', () => {
    const source = readFileSync(join(__dirname, 'member-portal.service.ts'), 'utf8');
    expect(source).not.toMatch(/paymentDate:\s*new Date\(\)/);
    expect(source.match(/paymentDate:\s*businessDay\(\)/g)).toHaveLength(2);
  });

  it('businessDay() is already the next day at 00:30 IST', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T19:00:00.000Z')); // 27 Dec, 00:30 IST
    expect(businessDay().toISOString().slice(0, 10)).toBe('2026-12-27');
  });
});
