import 'app_clock.dart';

/// Membership end dates come from a DATE column, sent as UTC midnight of the
/// last day (`2027-01-26T00:00:00.000Z`). A membership runs through that
/// WHOLE India day and ends at local midnight — the same rule as
/// `apps/api/src/modules/members/utils/membership-validity.util.ts`.
/// Comparing the raw instant with `DateTime.now()` ended it at 05:30 IST on
/// its last day instead.

/// The calendar day of a DATE-column value, as a UTC-midnight `DateTime`.
DateTime membershipDay(DateTime date) {
  final u = date.toUtc();
  return DateTime.utc(u.year, u.month, u.day);
}

DateTime _todayIndia(DateTime? now) {
  final n = now ?? AppClock.now();
  return DateTime.utc(n.year, n.month, n.day);
}

/// Whole days after today the membership still runs: 0 on its last day,
/// negative once it has ended. [now] is India wall-clock time (tests only).
int membershipDaysLeft(DateTime endDate, {DateTime? now}) =>
    membershipDay(endDate).difference(_todayIndia(now)).inDays;

/// True while the membership is still usable (through its whole last day).
bool membershipValid(DateTime endDate, {DateTime? now}) =>
    membershipDaysLeft(endDate, now: now) >= 0;
