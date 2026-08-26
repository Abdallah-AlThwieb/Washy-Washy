import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api_exception.dart';
import 'id_gen.dart';
import '../config/app_config.dart';

/// The single HTTP entry point.
///
/// Three things it handles that a bare Dio does not:
///
///  1. **Silent token refresh with request queueing.** Access tokens live 15
///     minutes. When one expires, the first 401 triggers a refresh and every
///     other in-flight request parks until it resolves — otherwise five
///     parallel calls fire five refreshes and the server's reuse-detection
///     revokes the whole token family, logging the user out for no reason.
///
///  2. **Idempotency keys on mutations.** Jordanian mobile data drops
///     constantly. A retried checkout must not double-charge.
///
///  3. **Typed errors.** The API returns `{error:{code,message,traceId}}`;
///     this turns that into something the UI can switch on, and surfaces the
///     server's own Arabic/English message rather than inventing one.
class ApiClient {
  ApiClient._(this._dio, this._storage);

  final Dio _dio;
  final FlutterSecureStorage _storage;

  static const _accessKey = 'washy.access_token';
  static const _refreshKey = 'washy.refresh_token';

  /// Set while a refresh is in flight so concurrent 401s wait rather than
  /// each firing their own refresh.
  Completer<bool>? _refreshInFlight;

  /// Invoked when refresh fails for good — the app routes back to sign-in.
  void Function()? onSessionExpired;

  factory ApiClient.create({String? baseUrl}) {
    final dio = Dio(
      BaseOptions(
        baseUrl: baseUrl ?? AppConfig.apiBaseUrl,
        connectTimeout: const Duration(seconds: 15),
        // Generous: a cleaner uploading a photo from a basement needs it.
        receiveTimeout: const Duration(seconds: 45),
        sendTimeout: const Duration(seconds: 60),
        headers: {'Accept': 'application/json'},
        // We inspect non-2xx ourselves rather than letting Dio throw raw.
        validateStatus: (status) => status != null && status < 500,
      ),
    );

    final client = ApiClient._(dio, const FlutterSecureStorage(
      aOptions: AndroidOptions(encryptedSharedPreferences: true),
      iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock),
    ));

    dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: client._onRequest,
        onResponse: client._onResponse,
        onError: client._onError,
      ),
    );

    return client;
  }

  Dio get raw => _dio;

  // ── Token storage ────────────────────────────────────────────────────────

  Future<void> saveTokens({required String accessToken, required String refreshToken}) async {
    await Future.wait([
      _storage.write(key: _accessKey, value: accessToken),
      _storage.write(key: _refreshKey, value: refreshToken),
    ]);
  }

  Future<void> clearTokens() async {
    await Future.wait([_storage.delete(key: _accessKey), _storage.delete(key: _refreshKey)]);
  }

  Future<bool> get hasSession async => (await _storage.read(key: _refreshKey)) != null;

  // ── Interceptors ─────────────────────────────────────────────────────────

  Future<void> _onRequest(RequestOptions options, RequestInterceptorHandler handler) async {
    if (options.extra['skipAuth'] != true) {
      final token = await _storage.read(key: _accessKey);
      if (token != null) options.headers['Authorization'] = 'Bearer $token';
    }

    options.headers['Accept-Language'] = AppConfig.locale;
    options.headers['X-App-Version'] = AppConfig.version;
    options.headers['X-Device-Id'] = await AppConfig.deviceId();
    options.headers['X-Request-Id'] = newId();

    // Any state-changing call gets an idempotency key. Callers may pass their
    // own via extra['idempotencyKey'] so a user-initiated retry of the *same*
    // logical action reuses it, while a genuinely new action gets a fresh one.
    const mutating = {'POST', 'PATCH', 'PUT', 'DELETE'};
    if (mutating.contains(options.method.toUpperCase())) {
      options.headers['Idempotency-Key'] = options.extra['idempotencyKey'] ?? newId();
    }

    handler.next(options);
  }

  void _onResponse(Response response, ResponseInterceptorHandler handler) {
    final status = response.statusCode ?? 0;
    if (status >= 200 && status < 300) {
      handler.next(response);
      return;
    }

    // 401 falls through to the refresh path below.
    if (status == 401 && response.requestOptions.extra['skipAuth'] != true) {
      handler.reject(
        DioException(requestOptions: response.requestOptions, response: response),
        true,
      );
      return;
    }

    handler.reject(
      DioException(
        requestOptions: response.requestOptions,
        response: response,
        error: ApiException.fromResponse(response),
        type: DioExceptionType.badResponse,
      ),
      true,
    );
  }

  Future<void> _onError(DioException error, ErrorInterceptorHandler handler) async {
    final options = error.requestOptions;
    final status = error.response?.statusCode;

    // ── 401: refresh once, then replay the original request ──
    if (status == 401 && options.extra['skipAuth'] != true && options.extra['isRetry'] != true) {
      final refreshed = await _refreshTokens();

      if (refreshed) {
        options.extra['isRetry'] = true;
        try {
          final response = await _dio.fetch(options);
          handler.resolve(response);
          return;
        } catch (e) {
          handler.reject(e is DioException ? e : error);
          return;
        }
      }

      await clearTokens();
      onSessionExpired?.call();
      handler.reject(
        DioException(
          requestOptions: options,
          error: const ApiException(
            code: 'SESSION_EXPIRED',
            message: 'Your session has expired. Please sign in again.',
            statusCode: 401,
          ),
        ),
      );
      return;
    }

    handler.reject(
      DioException(
        requestOptions: options,
        response: error.response,
        error: _mapError(error),
        type: error.type,
      ),
    );
  }

  /// Refresh, coalescing concurrent callers onto one network round trip.
  Future<bool> _refreshTokens() async {
    if (_refreshInFlight != null) return _refreshInFlight!.future;

    final completer = Completer<bool>();
    _refreshInFlight = completer;

    try {
      final refreshToken = await _storage.read(key: _refreshKey);
      if (refreshToken == null) {
        completer.complete(false);
        return false;
      }

      // A bare Dio so this call cannot recurse back through the interceptor.
      final response = await Dio(BaseOptions(baseUrl: _dio.options.baseUrl)).post<Map<String, dynamic>>(
        '/api/v1/auth/refresh',
        data: {'refreshToken': refreshToken, 'deviceId': await AppConfig.deviceId()},
      );

      final data = response.data;
      if (data == null || data['accessToken'] == null) {
        completer.complete(false);
        return false;
      }

      await saveTokens(
        accessToken: data['accessToken'] as String,
        refreshToken: data['refreshToken'] as String,
      );
      completer.complete(true);
      return true;
    } catch (_) {
      completer.complete(false);
      return false;
    } finally {
      _refreshInFlight = null;
    }
  }

  ApiException _mapError(DioException error) {
    if (error.response != null) return ApiException.fromResponse(error.response!);

    switch (error.type) {
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.sendTimeout:
      case DioExceptionType.receiveTimeout:
        return const ApiException(
          code: 'TIMEOUT',
          message: 'The connection timed out. Check your signal and try again.',
        );
      case DioExceptionType.cancel:
        return const ApiException(code: 'CANCELLED', message: 'Request cancelled.');
      default:
        if (error.error is SocketException) {
          return const ApiException(
            code: 'OFFLINE',
            message: 'You appear to be offline.',
          );
        }
        return ApiException(
          code: 'NETWORK_ERROR',
          message: error.message ?? 'Something went wrong. Please try again.',
        );
    }
  }

  // ── Verbs ────────────────────────────────────────────────────────────────

  Future<T> get<T>(String path, {Map<String, dynamic>? query, bool skipAuth = false}) async {
    final response = await _dio.get<T>(
      path,
      queryParameters: query,
      options: Options(extra: {'skipAuth': skipAuth}),
    );
    return response.data as T;
  }

  Future<T> post<T>(
    String path, {
    Object? data,
    Map<String, dynamic>? query,
    bool skipAuth = false,
    String? idempotencyKey,
  }) async {
    final response = await _dio.post<T>(
      path,
      data: data,
      queryParameters: query,
      options: Options(extra: {'skipAuth': skipAuth, 'idempotencyKey': idempotencyKey}),
    );
    return response.data as T;
  }

  Future<T> patch<T>(String path, {Object? data}) async {
    final response = await _dio.patch<T>(path, data: data);
    return response.data as T;
  }

  Future<T> delete<T>(String path) async {
    final response = await _dio.delete<T>(path);
    return response.data as T;
  }
}
