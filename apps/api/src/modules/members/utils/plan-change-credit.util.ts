/**
 * Credit carried from the old membership into the new one on an upgrade or
 * downgrade (`MemberService#changePlan`). Pure, no I/O.
 *
 * Rule — the member pays for what they USED of the old plan; whatever they
 * still hold beyond that moves to the new plan:
 *
 *   held      = paidNet + oldDiscount
 *   usedValue = oldPlanFinalPrice × usedDays / totalDays + oldFees
 *   credit    = max(0, held − usedValue), capped at the new plan's final price
 *
 * - `paidNet` is every received payment on the old membership NET of refunds.
 * - `oldDiscount` is the old membership's `discountAtAssignment`. The credit
 *   itself is stored there on the new membership, so counting it as "held"
 *   lets a second upgrade carry it again. A staff discount is treated the same
 *   way: it is a cut on the whole plan, so its unused part moves along too.
 * - One-off fees (joining/registration) count as fully used on day one.
 * - An unpaid part of the days already used is NOT carried as a debt (same as
 *   before: superseding the old membership voids its open balance), and credit
 *   above the new plan's price is not paid back here (a downgrade after paying
 *   in full); staff refund that part by hand.
 */
export interface PlanChangeCreditInput {
  oldPlanFinalPrice: number;
  oldFees: number;
  oldDiscount: number;
  paidNet: number;
  usedDays: number;
  totalDays: number;
  newFinalPrice: number;
}

export interface PlanChangeCredit {
  held: number;
  usedValue: number;
  credit: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function computePlanChangeCredit(i: PlanChangeCreditInput): PlanChangeCredit {
  const total = Math.max(1, i.totalDays);
  const used = Math.min(Math.max(0, i.usedDays), total);
  const held = round2(Math.max(0, i.paidNet) + Math.max(0, i.oldDiscount));
  const usedValue = round2((i.oldPlanFinalPrice * used) / total + Math.max(0, i.oldFees));
  const credit = round2(Math.min(Math.max(0, held - usedValue), Math.max(0, i.newFinalPrice)));
  return { held, usedValue, credit };
}
