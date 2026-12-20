import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../../core/di/service_locator.dart';
import '../../../../core/network/api_exception.dart';
import '../../../../core/theme/app_colors.dart';
import '../../../../core/theme/app_radii.dart';
import '../../../../core/theme/app_text_styles.dart';
import '../../../../core/utils/app_currency.dart';
import '../../../../models/gym_member.dart';
import '../../../../models/payable_invoice.dart';
import '../../../../models/payment_link_result.dart';
import '../../../../repositories/finance_repository.dart';
import '../../../../repositories/payment_repository.dart';
import '../../../../shared/widgets/app_button.dart';

/// Opens the "Send payment link" window for [member]. Completes with `true`
/// when a link was created or sent again, so the caller can refresh.
Future<bool> showSendPaymentLinkSheet(
  BuildContext context,
  GymMember member,
) async {
  final sent = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    backgroundColor: AppColors.surface2,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadii.card)),
    ),
    builder: (_) => SendPaymentLinkSheet(member: member),
  );
  return sent ?? false;
}

/// Same flow as web's `SendPaymentLinkDialog`: the API works out which dues
/// the money is for and sends an already open link again instead of failing.
/// One link settles one invoice, so with several unpaid invoices staff pick
/// which one. The link stays on screen to copy if a message does not arrive.
class SendPaymentLinkSheet extends StatefulWidget {
  const SendPaymentLinkSheet({super.key, required this.member});

  final GymMember member;

  @override
  State<SendPaymentLinkSheet> createState() => _SendPaymentLinkSheetState();
}

class _SendPaymentLinkSheetState extends State<SendPaymentLinkSheet> {
  List<PayableInvoice>? _invoices;
  String? _pickedId;
  bool _sending = false;
  bool _copied = false;
  String? _error;
  PaymentLinkResult? _result;

  bool get _hasEmail => widget.member.email?.isNotEmpty ?? false;
  bool get _hasPhone => widget.member.phone?.isNotEmpty ?? false;

  /// Set only when there is a real choice to make.
  PayableInvoice? get _picked {
    final invoices = _invoices ?? const <PayableInvoice>[];
    if (invoices.length < 2) return null;
    return invoices.firstWhere(
      (i) => i.id == _pickedId,
      orElse: () => invoices.first,
    );
  }

  double get _amount => _picked?.total ?? widget.member.outstandingAmount;

  static String _money(double v) => '${AppCurrency.symbol}'
      '${v.toStringAsFixed(v == v.roundToDouble() ? 0 : 2)}';

  @override
  void initState() {
    super.initState();
    _loadInvoices();
  }

  Future<void> _loadInvoices() async {
    var invoices = const <PayableInvoice>[];
    try {
      invoices = await getIt<PaymentRepository>()
          .outstandingInvoices(widget.member.id);
    } on ApiException {
      // No invoice permission or a network blip — the API decides instead.
    }
    if (mounted) setState(() => _invoices = invoices);
  }

  Future<void> _send() async {
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final result = await getIt<FinanceRepository>().createPaymentLink(
        memberId: widget.member.id,
        amount: _amount,
        invoiceId: _picked?.id,
        notifyEmail: _hasEmail,
        notifySms: _hasPhone,
      );
      if (mounted) setState(() => _result = result);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.detailedMessage);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _copy() async {
    await Clipboard.setData(ClipboardData(text: _result!.shortUrl));
    if (mounted) setState(() => _copied = true);
  }

  @override
  Widget build(BuildContext context) {
    final result = _result;
    return PopScope(
      canPop: !_sending,
      child: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: result == null ? _form() : _sent(result),
          ),
        ),
      ),
    );
  }

  List<Widget> _form() {
    final channels = [if (_hasEmail) 'email', if (_hasPhone) 'SMS'];
    final invoices = _invoices;
    final picked = _picked;
    return [
      Text('Send payment link?', style: AppText.display(size: 18)),
      const SizedBox(height: 6),
      Text(
        channels.isEmpty
            ? '${widget.member.name} has no email or mobile number. Add one '
                'first, then send the link.'
            : 'Sends ${widget.member.name} a payment link for '
                '${_money(_amount)} by ${channels.join(' and ')}.',
        style: AppText.body(size: 13, color: AppColors.inkSoft),
      ),
      if (picked != null) ...[
        const SizedBox(height: 14),
        Text(
          'Which invoice should the member pay?',
          style: AppText.body(size: 13, weight: FontWeight.w700),
        ),
        for (final invoice in invoices!) _invoiceRow(invoice, picked),
      ],
      if (_error != null) ...[
        const SizedBox(height: 14),
        Text(
          _error!,
          style: AppText.body(size: 13, color: AppColors.danger),
        ),
      ],
      const SizedBox(height: 18),
      AppButton(
        label: _error == null ? 'Send link' : 'Try again',
        icon: Icons.send_rounded,
        loading: _sending || invoices == null,
        onPressed:
            channels.isEmpty || invoices == null || _sending ? null : _send,
      ),
    ];
  }

  Widget _invoiceRow(PayableInvoice invoice, PayableInvoice picked) {
    final selected = invoice.id == picked.id;
    final due = invoice.dueDate;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Semantics(
        selected: selected,
        button: true,
        child: InkWell(
          borderRadius: BorderRadius.circular(AppRadii.field),
          onTap: _sending ? null : () => setState(() => _pickedId = invoice.id),
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(AppRadii.field),
              border: Border.all(
                color: selected ? AppColors.success : AppColors.line,
              ),
            ),
            child: Row(
              children: [
                Icon(
                  selected
                      ? Icons.radio_button_checked_rounded
                      : Icons.radio_button_off_rounded,
                  size: 18,
                  color: selected ? AppColors.success : AppColors.inkFaint,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    due == null
                        ? invoice.number
                        : '${invoice.number} · due '
                            '${due.day}/${due.month}/${due.year}',
                    style: AppText.body(size: 13),
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  _money(invoice.total),
                  style: AppText.body(size: 13, weight: FontWeight.w700),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> _sent(PaymentLinkResult result) {
    final sentBy = [
      if (result.notifiedEmail) 'email',
      if (result.notifiedSms) 'SMS',
    ].join(' and ');
    return [
      Row(
        children: [
          Icon(Icons.check_circle_rounded, color: AppColors.success),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              result.reused ? 'Payment link sent again' : 'Payment link ready',
              style: AppText.display(size: 18),
            ),
          ),
        ],
      ),
      const SizedBox(height: 6),
      Text(
        '${sentBy.isEmpty ? 'The link is ready but the message could not be '
            'sent. Copy it and share it with ${widget.member.name}.' : 'Sent '
            'to ${widget.member.name} by $sentBy.'}'
        '${result.reused ? ' This is the same link as before, so the member '
            'can only pay once.' : ''}',
        style: AppText.body(size: 13, color: AppColors.inkSoft),
      ),
      const SizedBox(height: 14),
      Container(
        padding: const EdgeInsets.fromLTRB(12, 4, 4, 4),
        decoration: BoxDecoration(
          color: AppColors.surface3,
          borderRadius: BorderRadius.circular(AppRadii.field),
        ),
        child: Row(
          children: [
            Expanded(
              child: SelectableText(
                result.shortUrl,
                maxLines: 1,
                style: AppText.body(size: 13, weight: FontWeight.w700),
              ),
            ),
            TextButton.icon(
              onPressed: _copy,
              icon: Icon(
                _copied ? Icons.check_rounded : Icons.copy_rounded,
                size: 16,
              ),
              label: Text(_copied ? 'Copied' : 'Copy'),
            ),
          ],
        ),
      ),
      const SizedBox(height: 18),
      AppButton(label: 'Done', onPressed: () => Navigator.pop(context, true)),
    ];
  }
}
