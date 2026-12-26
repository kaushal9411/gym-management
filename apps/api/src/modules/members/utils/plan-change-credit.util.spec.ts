import { describe, expect, it } from 'vitest';

import { computePlanChangeCredit } from './plan-change-credit.util';

const base = { oldFees: 0, oldDiscount: 0 };

describe('computePlanChangeCredit', () => {
  it('carries everything paid when the old plan is changed on its first day (smoke case)', () => {
    expect(computePlanChangeCredit({ ...base, oldPlanFinalPrice: 2064.99, paidNet: 400, usedDays: 0, totalDays: 31, newFinalPrice: 2064.99 }).credit).toBe(400);
  });

  it('charges the days already used before carrying the rest', () => {
    // 10 of 30 days used of a 900 plan = 300 used; 900 paid → 600 carried.
    expect(computePlanChangeCredit({ ...base, oldPlanFinalPrice: 900, paidNet: 900, usedDays: 10, totalDays: 30, newFinalPrice: 3000 })).toEqual({ held: 900, usedValue: 300, credit: 600 });
  });

  it('gives no credit when the member paid less than they used', () => {
    expect(computePlanChangeCredit({ ...base, oldPlanFinalPrice: 900, paidNet: 100, usedDays: 15, totalDays: 30, newFinalPrice: 3000 }).credit).toBe(0);
  });

  it('counts one-off fees as fully used on day one', () => {
    expect(computePlanChangeCredit({ ...base, oldFees: 500, oldPlanFinalPrice: 1000, paidNet: 1500, usedDays: 0, totalDays: 30, newFinalPrice: 5000 }).credit).toBe(1000);
  });

  it('carries an earlier credit again on a second change (credit is stored as the discount)', () => {
    // Plan 1000, 400 credit carried in, 600 paid, changed again on day 0 → 1000 held.
    expect(computePlanChangeCredit({ ...base, oldDiscount: 400, oldPlanFinalPrice: 1000, paidNet: 600, usedDays: 0, totalDays: 30, newFinalPrice: 5000 }).credit).toBe(1000);
  });

  it('spreads a staff discount over the plan days', () => {
    // 1000 plan, 100 off, 900 paid, half used → 1000 held − 500 used = 500.
    expect(computePlanChangeCredit({ ...base, oldDiscount: 100, oldPlanFinalPrice: 1000, paidNet: 900, usedDays: 15, totalDays: 30, newFinalPrice: 5000 }).credit).toBe(500);
  });

  it('never credits more than the new plan costs (downgrade after paying in full)', () => {
    expect(computePlanChangeCredit({ ...base, oldPlanFinalPrice: 5000, paidNet: 5000, usedDays: 0, totalDays: 90, newFinalPrice: 1000 }).credit).toBe(1000);
  });

  it('clamps odd day counts and negative inputs', () => {
    expect(computePlanChangeCredit({ ...base, oldPlanFinalPrice: 1000, paidNet: 1000, usedDays: 40, totalDays: 30, newFinalPrice: 2000 }).credit).toBe(0);
    expect(computePlanChangeCredit({ ...base, oldPlanFinalPrice: 1000, paidNet: 1000, usedDays: -3, totalDays: 0, newFinalPrice: 2000 }).credit).toBe(1000);
    expect(computePlanChangeCredit({ ...base, oldPlanFinalPrice: 1000, paidNet: -50, usedDays: 0, totalDays: 30, newFinalPrice: 2000 }).credit).toBe(0);
  });

  it('rounds to the paisa', () => {
    // 1/3 of 1000 used = 333.333… → 333.33; 1000 paid → 666.67.
    expect(computePlanChangeCredit({ ...base, oldPlanFinalPrice: 1000, paidNet: 1000, usedDays: 10, totalDays: 30, newFinalPrice: 2000 }).credit).toBe(666.67);
  });
});
