import { businessDay } from '../../../core/utils/business-time';

const DAY_MS = 86_400_000;

/** A membership's `endDate` is a DATE column (UTC midnight of its calendar day); this is that day as a UTC-midnight instant. */
function endDay(endDate: Date | string): number {
  const iso = typeof endDate === 'string' ? endDate.slice(0, 10) : endDate.toISOString().slice(0, 10);
  return new Date(`${iso}T00:00:00.000Z`).getTime();
}

/**
 * True while a membership is still usable: it runs through the WHOLE India business day of its `endDate` and ends at
 * local midnight. Comparing the DATE column against `new Date()` instead ended it at 05:30 IST on its last day
 * (UTC midnight). Use this for check-in, class booking, "can check in" flags and renewal eligibility.
 */
export function membershipValidOn(endDate: Date | string, now: Date = new Date()): boolean {
  return endDay(endDate) >= businessDay(now).getTime();
}

/** Whole days after today the membership still runs: 0 on its last day, negative once it has ended. */
export function membershipDaysLeft(endDate: Date | string, now: Date = new Date()): number {
  return Math.round((endDay(endDate) - businessDay(now).getTime()) / DAY_MS);
}
