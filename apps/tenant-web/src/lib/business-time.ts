/**
 * FitCloud runs on Indian Standard Time. "Today" in a form default, an export
 * file name or a date filter is India's calendar day — never
 * `new Date().toISOString().slice(0, 10)`, which is the UTC date and is a day
 * behind for the first 5½ hours of every Indian morning.
 *
 * Mirror of `apps/api/src/core/utils/business-time.ts` — keep the two in step.
 */
export const BUSINESS_TIMEZONE = 'Asia/Kolkata';
export const BUSINESS_COUNTRY = 'India';

const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** `YYYY-MM-DD` of `instant` (default: now) on India's calendar. */
export function businessDate(instant: Date = new Date()): string {
  return formatter.format(instant);
}

/**
 * Days a membership still runs, counting today: 1 on its last day, 0 once it has ended.
 * A membership is valid through the whole India calendar day of its end date (same rule as
 * the API's membership-validity.util and mobile's membership_dates.dart).
 */
export function membershipDaysLeftInclusive(endDate: string | Date, now: Date = new Date()): number {
  const end = (typeof endDate === 'string' ? endDate : endDate.toISOString()).slice(0, 10);
  const diff = Math.round((Date.parse(end) - Date.parse(businessDate(now))) / 86_400_000);
  return Math.max(0, diff + 1);
}
