import 'package:dio/dio.dart';

/// A server error the UI can reason about.
///
/// The API returns `{ error: { code, message, details, traceId } }` and the
/// message is already localised to the caller's Accept-Language, so we show
/// the server's text rather than inventing our own — that keeps Arabic copy
/// in one place instead of duplicated across three clients.
class ApiException implements Exception {
  const ApiException({
    required this.code,
    required this.message,
    this.details,
    this.statusCode,
    this.traceId,
  });

  final String code;
  final String message;
  final Map<String, dynamic>? details;
  final int? statusCode;
  final String? traceId;

  factory ApiException.fromResponse(Response response) {
    final data = response.data;

    if (data is Map && data['error'] is Map) {
      final error = data['error'] as Map;
      return ApiException(
        code: error['code']?.toString() ?? 'ERROR',
        message: error['message']?.toString() ?? 'Something went wrong.',
        details: error['details'] is Map ? Map<String, dynamic>.from(error['details']) : null,
        statusCode: response.statusCode,
        traceId: error['traceId']?.toString(),
      );
    }

    return ApiException(
      code: 'HTTP_${response.statusCode}',
      message: 'Something went wrong. Please try again.',
      statusCode: response.statusCode,
    );
  }

  /// Errors the user can resolve by acting, versus ones they can only retry.
  bool get isActionable => const {
        'PARKING_DETAIL_REQUIRED',
        'OUT_OF_SERVICE_AREA',
        'SLOT_FULL',
        'WINDOW_CLOSED',
        'SLOT_FROZEN',
        'INSUFFICIENT_FUNDS',
        'PROMO_INVALID',
        'PROMO_ALREADY_USED',
        'RESCHEDULE_LIMIT',
        'NIGHT_NOT_AVAILABLE_IN_ZONE',
      }.contains(code);

  bool get isRetryable => const {
        'TIMEOUT',
        'OFFLINE',
        'NETWORK_ERROR',
        'GATEWAY_UNREACHABLE',
        'WRITE_CONFLICT',
        'INTERNAL_ERROR',
      }.contains(code);

  bool get requiresReauth => code == 'SESSION_EXPIRED' || statusCode == 401;

  @override
  String toString() => 'ApiException($code): $message';
}
