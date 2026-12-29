import 'package:flutter_test/flutter_test.dart';
import 'package:gym_saas_mobile/core/utils/membership_dates.dart';

void main() {
  // DATE column as the API sends it: last day is 26 Jan.
  final end = DateTime.parse('2027-01-26T00:00:00.000Z');
  // `now` is India wall-clock time, as AppClock.now() returns it.
  DateTime india(int day, int hour, int minute) =>
      DateTime(2027, 1, day, hour, minute);

  test('valid through the whole last India day, including after 05:30', () {
    expect(membershipValid(end, now: india(26, 0, 1)), isTrue);
    expect(membershipValid(end, now: india(26, 5, 29)), isTrue);
    expect(membershipValid(end, now: india(26, 5, 31)), isTrue);
    expect(membershipValid(end, now: india(26, 23, 59)), isTrue);
  });

  test('ends at India midnight', () {
    expect(membershipValid(end, now: india(27, 0, 1)), isFalse);
  });

  test('days left: 0 on the last day, negative after', () {
    expect(membershipDaysLeft(end, now: india(25, 23, 59)), 1);
    expect(membershipDaysLeft(end, now: india(26, 10, 0)), 0);
    expect(membershipDaysLeft(end, now: india(27, 0, 1)), -1);
  });
}
