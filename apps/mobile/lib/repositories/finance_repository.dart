import 'package:dio/dio.dart';

import '../core/network/api_exception.dart';
import '../models/finance_summary.dart';
import '../models/member_payment.dart';
import '../models/member_summary.dart';
import '../models/payment_link_result.dart';

class FinanceRepository {
  FinanceRepository(this._dio);

  final Dio _dio;

  Future<FinanceSummary> summary({String? branchId}) async {
    try {
      final response = await _dio.get<Map<String, dynamic>>(
        '/finance/summary',
        queryParameters: {if (branchId != null) 'branchId': branchId},
      );
      return FinanceSummary.fromJson(
        response.data!['data'] as Map<String, dynamic>,
      );
    } on DioException catch (e) {
      throw _mapError(e);
    }
  }

  /// Narrow bridge into `/members?search=` for the Record Payment member
  /// picker — see `MemberSummary`'s doc comment for why this isn't a full
  /// members repository.
  Future<List<MemberSummary>> searchMembers(String query) async {
    if (query.trim().isEmpty) return [];
    try {
      final response = await _dio.get<Map<String, dynamic>>(
        '/members',
        queryParameters: {'search': query.trim(), 'page': 1, 'limit': 10},
      );
      final data = response.data!['data'] as Map<String, dynamic>;
      final items = data['items'] as List;
      return items
          .map((e) => MemberSummary.fromJson(e as Map<String, dynamic>))
          .toList();
    } on DioException catch (e) {
      throw _mapError(e);
    }
  }

  Future<MemberPayment> recordPayment({
    required String memberId,
    required double amount,
    required String method,
    String? membershipId,
    double? discount,
    double? tax,
    String? status,
    String? invoiceId,
    String? paymentDate,
    String? transactionReference,
    String? notes,
  }) async {
    try {
      final response = await _dio.post<Map<String, dynamic>>(
        '/payments',
        data: {
          'memberId': memberId,
          'amount': amount,
          'method': method,
          if (membershipId != null) 'membershipId': membershipId,
          if (invoiceId != null) 'invoiceId': invoiceId,
          if (discount != null && discount > 0) 'discount': discount,
          if (tax != null && tax > 0) 'tax': tax,
          if (status != null) 'status': status,
          if (paymentDate != null && paymentDate.isNotEmpty)
            'paymentDate': paymentDate,
          if (transactionReference != null && transactionReference.isNotEmpty)
            'transactionReference': transactionReference,
          if (notes != null && notes.isNotEmpty) 'notes': notes,
        },
      );
      return MemberPayment.fromJson(
        response.data!['data'] as Map<String, dynamic>,
      );
    } on DioException catch (e) {
      throw _mapError(e);
    }
  }

  /// `POST /payments/razorpay/link` — staff never handle card details; the
  /// payment row is created PENDING and the member pays via `shortUrl`.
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
    try {
      final response = await _dio.post<Map<String, dynamic>>(
        '/payments/razorpay/link',
        data: {
          'memberId': memberId,
          'amount': amount,
          if (invoiceId != null) 'invoiceId': invoiceId,
          if (discount != null && discount > 0) 'discount': discount,
          if (tax != null && tax > 0) 'tax': tax,
          if (notes != null && notes.isNotEmpty) 'notes': notes,
          if (notifyEmail != null) 'notifyEmail': notifyEmail,
          if (notifySms != null) 'notifySms': notifySms,
        },
        // The server waits and retries when Razorpay is busy.
        options: Options(receiveTimeout: const Duration(seconds: 45)),
      );
      return PaymentLinkResult.fromJson(
        response.data!['data'] as Map<String, dynamic>,
      );
    } on DioException catch (e) {
      throw _mapError(e);
    }
  }

  ApiException _mapError(DioException e) {
    if (e.type == DioExceptionType.connectionError ||
        e.type == DioExceptionType.connectionTimeout) {
      return ApiException.network();
    }
    return ApiException.fromResponseData(
      e.response?.data,
      e.response?.statusCode,
    );
  }
}
