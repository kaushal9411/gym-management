import type { DurationType } from '../types';

/**
 * "1 month", "3 months", "7 days" — from the plan's own duration. Use this,
 * never `durationDays` (a fixed 30-days-a-month approximation): a 1-month
 * plan runs to the same date next month, e.g. 26 Dec → 26 Jan is 31 days.
 */
export function formatPlanDuration(value: number, type: DurationType): string {
  const unit = type.toLowerCase().replace(/s$/, '');
  return `${value} ${value === 1 ? unit : `${unit}s`}`;
}
