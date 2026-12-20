import 'member_payment.dart';

/// Mirrors `POST /payments/razorpay/link`'s
/// `{ payment, shortUrl, paymentLinkId, notifiedEmail, notifiedSms, reused }`.
class PaymentLinkResult {
  const PaymentLinkResult({
    required this.payment,
    required this.shortUrl,
    this.notifiedEmail = false,
    this.notifiedSms = false,
    this.reused = false,
  });

  final MemberPayment payment;
  final String shortUrl;

  /// Whether the server actually sent the link by email / SMS.
  final bool notifiedEmail;
  final bool notifiedSms;

  /// The member already had an open link for the same dues — that one was
  /// sent again instead of creating a second.
  final bool reused;

  factory PaymentLinkResult.fromJson(Map<String, dynamic> json) =>
      PaymentLinkResult(
        payment:
            MemberPayment.fromJson(json['payment'] as Map<String, dynamic>),
        shortUrl: json['shortUrl'] as String,
        notifiedEmail: json['notifiedEmail'] == true,
        notifiedSms: json['notifiedSms'] == true,
        reused: json['reused'] == true,
      );
}
