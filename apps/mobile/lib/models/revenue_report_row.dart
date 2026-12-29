import 'payments_analytics.dart' show jsonMoney;

/// Mirrors `RevenueReportRow` (`GET /reports/revenue`). `date` is a bare
/// `YYYY-MM-DD` (a `@db.Date` column) and `amount` a DECIMAL string.
///
/// [method] is the API's display source (payment method, or the income
/// category for manual income). [paymentMethod] is the real method — null for
/// manual income — and [category] the income category; an older API without
/// them falls back to [method].
class RevenueReportRow {
  const RevenueReportRow({
    required this.date,
    required this.branch,
    required this.method,
    required this.paymentMethod,
    required this.category,
    required this.amount,
  });

  final String date;
  final String branch;
  final String method;
  final String? paymentMethod;
  final String category;
  final double amount;

  /// Manual income (no member payment behind it).
  bool get isManual => paymentMethod == null;

  factory RevenueReportRow.fromJson(Map<String, dynamic> json) =>
      RevenueReportRow(
        date: json['date']?.toString() ?? '',
        branch: json['branch']?.toString() ?? '',
        method: json['method']?.toString() ?? '',
        paymentMethod: json.containsKey('paymentMethod')
            ? json['paymentMethod']?.toString()
            : json['method']?.toString() ?? '',
        category: json['category']?.toString() ?? '',
        amount: jsonMoney(json['amount']),
      );
}
