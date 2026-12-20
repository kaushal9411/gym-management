import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get_it/get_it.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:gym_saas_mobile/core/network/api_exception.dart';
import 'package:gym_saas_mobile/features/finance/presentation/widgets/send_payment_link_sheet.dart';
import 'package:gym_saas_mobile/models/gym_member.dart';
import 'package:gym_saas_mobile/models/payable_invoice.dart';
import 'package:gym_saas_mobile/models/payment_link_result.dart';
import 'package:gym_saas_mobile/repositories/finance_repository.dart';
import 'package:gym_saas_mobile/repositories/payment_repository.dart';

GymMember _member({String? email = 'riya@x.test', String? phone = '9999'}) =>
    GymMember.fromJson({
      'id': 'm1',
      'memberId': 'MEM-0001',
      'firstName': 'Riya',
      'lastName': 'Shah',
      'name': 'Riya Shah',
      'email': email,
      'phone': phone,
      'status': 'ACTIVE',
      'branch': {'id': 'b1', 'name': 'Bandra'},
      'joiningDate': '2026-10-01',
      'createdAt': '2026-10-01T00:00:00.000Z',
      'outstandingAmount': '1250.00',
    });

PayableInvoice _invoice(String id, double total) => PayableInvoice(
      id: id,
      number: 'INV-$id',
      total: total,
      status: 'UNPAID',
      dueDate: DateTime(2026, 12, 20),
    );

class _PayRepo extends Fake implements PaymentRepository {
  List<PayableInvoice> invoices = [_invoice('1', 1250)];

  @override
  Future<List<PayableInvoice>> outstandingInvoices(String memberId) async =>
      invoices;
}

class _FinRepo extends Fake implements FinanceRepository {
  final sent = <Map<String, Object?>>[];
  ApiException? failure;
  bool reused = false;

  @override
  Future<PaymentLinkResult> createPaymentLink({
    required String memberId,
    required double amount,
    bool? notifyEmail,
    bool? notifySms,
    String? invoiceId,
    double? discount,
    double? tax,
    String? notes,
  }) async {
    sent.add({'amount': amount, 'invoiceId': invoiceId, 'sms': notifySms});
    if (failure != null) throw failure!;
    return PaymentLinkResult.fromJson({
      'payment': {'id': 'p1', 'status': 'PENDING'},
      'shortUrl': 'https://rzp.io/abc',
      'notifiedEmail': notifyEmail,
      'notifiedSms': false,
      'reused': reused,
    });
  }
}

void main() {
  late _PayRepo pay;
  late _FinRepo fin;

  setUp(() {
    GoogleFonts.config.allowRuntimeFetching = false;
    pay = _PayRepo();
    fin = _FinRepo();
    GetIt.instance
      ..registerSingleton<PaymentRepository>(pay)
      ..registerSingleton<FinanceRepository>(fin);
  });
  tearDown(() => GetIt.instance.reset());

  Future<void> open(WidgetTester tester, GymMember member) async {
    await tester.pumpWidget(
      MaterialApp(home: Scaffold(body: SendPaymentLinkSheet(member: member))),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
  }

  Future<void> tap(WidgetTester tester, String label) async {
    await tester.tap(find.text(label));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
  }

  testWidgets('one invoice: sends the amount due and shows the link',
      (tester) async {
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String?;
        }
        return null;
      },
    );
    await open(tester, _member());
    expect(find.textContaining('Which invoice'), findsNothing);
    await tap(tester, 'Send link');
    expect(fin.sent.single, {'amount': 1250.0, 'invoiceId': null, 'sms': true});
    expect(find.text('Payment link ready'), findsOneWidget);
    expect(find.textContaining('Sent to Riya Shah by email.'), findsOneWidget);
    await tap(tester, 'Copy');
    expect(copied, 'https://rzp.io/abc');
    expect(find.text('Copied'), findsOneWidget);
  });

  testWidgets('several invoices: sends for the one that is picked',
      (tester) async {
    pay.invoices = [_invoice('1', 250), _invoice('2', 1000)];
    await open(tester, _member());
    expect(find.textContaining('Which invoice'), findsOneWidget);
    await tester.tap(find.textContaining('INV-2'));
    await tester.pump();
    await tap(tester, 'Send link');
    expect(fin.sent.single['invoiceId'], '2');
    expect(fin.sent.single['amount'], 1000.0);
  });

  testWidgets('a failure shows the reason and can be tried again',
      (tester) async {
    fin.failure =
        const ApiException(message: 'Check the mobile number and try again.');
    await open(tester, _member());
    await tap(tester, 'Send link');
    expect(find.text('Check the mobile number and try again.'), findsOneWidget);
    fin
      ..failure = null
      ..reused = true;
    await tap(tester, 'Try again');
    expect(find.text('Payment link sent again'), findsOneWidget);
  });

  testWidgets('no email and no phone: nothing can be sent', (tester) async {
    await open(tester, _member(email: null, phone: null));
    expect(find.textContaining('Add one first'), findsOneWidget);
    await tester.tap(find.text('Send link'), warnIfMissed: false);
    await tester.pump();
    expect(fin.sent, isEmpty);
  });
}
