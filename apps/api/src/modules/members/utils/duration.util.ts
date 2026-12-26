import type { DurationType } from '@prisma/client';

/** Calendar-aware — adds real months/years (handles month-end/leap-year rollover via JS Date), not a flat day count. */
export function addDuration(date: Date, value: number, type: DurationType): Date {
  const result = new Date(date);
  if (type === 'DAYS') result.setDate(result.getDate() + value);
  else if (type === 'WEEKS') result.setDate(result.getDate() + value * 7);
  else if (type === 'MONTHS') result.setMonth(result.getMonth() + value);
  else result.setFullYear(result.getFullYear() + value);
  return result;
}

/**
 * `addDuration` for date-only values (`@db.Date` columns, stored as UTC
 * midnight — e.g. `businessDay()`): uses the UTC calendar so the result
 * doesn't depend on the server's own time zone. A 1-month plan from 26 Dec
 * ends 26 Jan (31 days); from 31 Jan it ends 3 Mar (JS month rollover, same
 * as `addDuration`).
 */
export function addDayDuration(day: Date, value: number, type: DurationType): Date {
  const result = new Date(day);
  if (type === 'DAYS') result.setUTCDate(result.getUTCDate() + value);
  else if (type === 'WEEKS') result.setUTCDate(result.getUTCDate() + value * 7);
  else if (type === 'MONTHS') result.setUTCMonth(result.getUTCMonth() + value);
  else result.setUTCFullYear(result.getUTCFullYear() + value);
  return result;
}

/** Fixed-length approximation for the `durationDays` display cache only — never used for real date math (see `addDuration`). */
export function approximateDurationDays(value: number, type: DurationType): number {
  if (type === 'DAYS') return value;
  if (type === 'WEEKS') return value * 7;
  if (type === 'MONTHS') return value * 30;
  return value * 365;
}
