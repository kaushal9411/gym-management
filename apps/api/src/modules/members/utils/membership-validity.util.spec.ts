import { describe, expect, it } from 'vitest';

import { membershipDaysLeft, membershipValidOn } from './membership-validity.util';

/** An instant given as India local time (IST = UTC+05:30). */
const ist = (local: string) => new Date(`${local}+05:30`);
const END = new Date('2027-01-26T00:00:00.000Z'); // DATE column: last day 26 Jan

describe('membershipValidOn — runs through the whole India last day', () => {
  it('is valid all through the last day, including after 05:30 IST (the old UTC cut-off)', () => {
    expect(membershipValidOn(END, ist('2027-01-26T00:01:00'))).toBe(true);
    expect(membershipValidOn(END, ist('2027-01-26T05:29:00'))).toBe(true);
    expect(membershipValidOn(END, ist('2027-01-26T05:31:00'))).toBe(true);
    expect(membershipValidOn(END, ist('2027-01-26T23:59:00'))).toBe(true);
  });

  it('ends at local midnight', () => {
    expect(membershipValidOn(END, ist('2027-01-27T00:01:00'))).toBe(false);
    expect(membershipValidOn(END, ist('2027-01-27T05:31:00'))).toBe(false);
  });

  it('accepts a YYYY-MM-DD string', () => {
    expect(membershipValidOn('2027-01-26', ist('2027-01-26T23:59:00'))).toBe(true);
    expect(membershipValidOn('2027-01-26', ist('2027-01-27T00:01:00'))).toBe(false);
  });
});

describe('membershipDaysLeft', () => {
  it('counts India days, 0 on the last day, negative after', () => {
    expect(membershipDaysLeft(END, ist('2027-01-25T23:59:00'))).toBe(1);
    expect(membershipDaysLeft(END, ist('2027-01-26T00:01:00'))).toBe(0);
    expect(membershipDaysLeft(END, ist('2027-01-26T23:59:00'))).toBe(0);
    expect(membershipDaysLeft(END, ist('2027-01-27T00:01:00'))).toBe(-1);
    expect(membershipDaysLeft(END, ist('2027-01-20T10:00:00'))).toBe(6);
  });
});
