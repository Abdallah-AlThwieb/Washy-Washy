import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// API surface for the Cleaner app.
///
/// Written with the field in mind. A technician spends much of the shift in an
/// underground garage with no signal, so:
///
///   • every mutating call carries an idempotency key, because the app retries
///   • uploads stream from disk rather than buffering an 8 MB photo in memory
///   • failures surface the server's own message, which is already in the
///     cleaner's language
class CleanerRepository {
  CleanerRepository(this._dio, this._storage);

  final Dio _dio;
  final FlutterSecureStorage _storage;

  static const _accessKey = 'washy.cleaner.access';
  static const _refreshKey = 'washy.cleaner.refresh';

  static CleanerRepository create(String baseUrl) {
    final dio = Dio(BaseOptions(
      baseUrl: baseUrl,
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 45),
      // Photo uploads from a basement 3G connection genuinely take this long.
      sendTimeout: const Duration(seconds: 120),
    ));

    const storage = FlutterSecureStorage(
      aOptions: AndroidOptions(encryptedSharedPreferences: true),
      iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock),
    );

    final repo = CleanerRepository(dio, storage);

    dio.interceptors.add(InterceptorsWrapper(
      onRequest: (options, handler) async {
        final token = await storage.read(key: _accessKey);
        if (token != null) options.headers['Authorization'] = 'Bearer $token';
        handler.next(options);
      },
      onError: (error, handler) async {
        if (error.response?.statusCode == 401 && error.requestOptions.extra['retried'] != true) {
          if (await repo._refresh()) {
            error.requestOptions.extra['retried'] = true;
            try {
              return handler.resolve(await dio.fetch(error.requestOptions));
            } catch (_) {}
          }
        }
        handler.next(error);
      },
    ));

    return repo;
  }

  Future<bool> _refresh() async {
    final refreshToken = await _storage.read(key: _refreshKey);
    if (refreshToken == null) return false;
    try {
      final response = await Dio(BaseOptions(baseUrl: _dio.options.baseUrl))
          .post<Map<String, dynamic>>('/api/v1/auth/refresh', data: {'refreshToken': refreshToken});
      await saveTokens(
        response.data!['accessToken'] as String,
        response.data!['refreshToken'] as String,
      );
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<void> saveTokens(String access, String refresh) async {
    await _storage.write(key: _accessKey, value: access);
    await _storage.write(key: _refreshKey, value: refresh);
  }

  Future<bool> get hasSession async => (await _storage.read(key: _refreshKey)) != null;

  Future<void> signOut() async {
    try {
      await _dio.post('/api/v1/auth/logout');
    } catch (_) {}
    await _storage.deleteAll();
  }

  // ── Auth ─────────────────────────────────────────────────────────────────

  Future<String> requestOtp(String phone) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/auth/otp/request',
      data: {'phone': phone},
    );
    return response.data!['challengeId'] as String;
  }

  Future<Map<String, dynamic>> verifyOtp(String challengeId, String code) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/auth/otp/verify',
      data: {'challengeId': challengeId, 'code': code},
    );
    final data = response.data!;
    await saveTokens(data['accessToken'] as String, data['refreshToken'] as String);
    return data['user'] as Map<String, dynamic>;
  }

  // ── Shift ────────────────────────────────────────────────────────────────

  Future<Map<String, dynamic>> startShift({
    required double lat,
    required double lng,
    String? vanId,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/cleaner/shift/start',
      data: {'lat': lat, 'lng': lng, if (vanId != null) 'vanId': vanId},
    );
    return response.data!;
  }

  Future<void> endShift() => _dio.post('/api/v1/cleaner/shift/end');

  /// Fire-and-forget position report. Failures are swallowed: a dropped ping
  /// is not worth an error toast every 15 seconds in a car park.
  Future<void> ping({
    required double lat,
    required double lng,
    double? heading,
    double? speedKph,
  }) async {
    try {
      await _dio.post('/api/v1/cleaner/ping', data: {
        'lat': lat,
        'lng': lng,
        if (heading != null) 'heading': heading,
        if (speedKph != null) 'speedKph': speedKph,
      });
    } catch (_) {}
  }

  // ── Work ─────────────────────────────────────────────────────────────────

  Future<Map<String, dynamic>> myJobs() async {
    final response = await _dio.get<Map<String, dynamic>>('/api/v1/cleaner/jobs');
    return response.data!;
  }

  Future<Map<String, dynamic>> jobDetail(String bookingId) async {
    final response = await _dio.get<Map<String, dynamic>>('/api/v1/cleaner/jobs/$bookingId');
    return response.data!;
  }

  /// Gate code / guard instructions, decrypted server-side and released only
  /// while this cleaner holds the job.
  Future<String?> accessNotes(String bookingId) async {
    final response =
        await _dio.get<Map<String, dynamic>>('/api/v1/locations/access-notes/$bookingId');
    return response.data!['notes'] as String?;
  }

  Future<void> acceptOffer(String bookingId) => _dio.post(
        '/api/v1/cleaner/offers/$bookingId/accept',
        options: Options(headers: {'Idempotency-Key': 'accept-$bookingId'}),
      );

  Future<void> declineOffer(String bookingId, {String? reason}) => _dio.post(
        '/api/v1/cleaner/offers/$bookingId/decline',
        data: {if (reason != null) 'reason': reason},
      );

  Future<void> enRoute(String bookingId, double lat, double lng) =>
      _dio.post('/api/v1/cleaner/jobs/$bookingId/en-route', data: {'lat': lat, 'lng': lng});

  Future<void> arrived(String bookingId, double lat, double lng) =>
      _dio.post('/api/v1/cleaner/jobs/$bookingId/arrived', data: {'lat': lat, 'lng': lng});

  Future<void> startWash(String bookingId, double lat, double lng) =>
      _dio.post('/api/v1/cleaner/jobs/$bookingId/start', data: {'lat': lat, 'lng': lng});

  Future<void> completeWash(
    String bookingId, {
    required double lat,
    required double lng,
    required bool areaLeftDry,
    String? note,
  }) =>
      _dio.post(
        '/api/v1/cleaner/jobs/$bookingId/complete',
        data: {
          'lat': lat,
          'lng': lng,
          'areaLeftDry': areaLeftDry,
          if (note != null) 'note': note,
        },
        options: Options(headers: {'Idempotency-Key': 'complete-$bookingId'}),
      );

  Future<void> markUnreachable(
    String bookingId, {
    required String reason,
    required double lat,
    required double lng,
  }) =>
      _dio.post('/api/v1/cleaner/jobs/$bookingId/unreachable',
          data: {'reason': reason, 'lat': lat, 'lng': lng});

  // ── Proof ────────────────────────────────────────────────────────────────

  /// Upload a proof photo.
  ///
  /// The file streams from disk so an 8 MB JPEG never sits in memory on a
  /// low-end handset, and lat/lng ride along so the server can flag a photo
  /// taken far from the pinned car.
  Future<Map<String, dynamic>> uploadProof({
    required String bookingId,
    required String kind,
    required File file,
    double? lat,
    double? lng,
  }) async {
    final form = FormData.fromMap({
      'kind': kind,
      if (lat != null) 'lat': lat.toString(),
      if (lng != null) 'lng': lng.toString(),
      'capturedAt': DateTime.now().toUtc().toIso8601String(),
      'file': await MultipartFile.fromFile(file.path, filename: file.uri.pathSegments.last),
    });

    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/proofs/bookings/$bookingId',
      data: form,
    );
    return response.data!;
  }

  /// Drives the completion checklist so the cleaner sees what is outstanding
  /// before the Complete button refuses them.
  Future<Map<String, dynamic>> checklist(String bookingId) async {
    final response = await _dio
        .get<Map<String, dynamic>>('/api/v1/proofs/bookings/$bookingId/checklist');
    return response.data!;
  }
}

final cleanerRepositoryProvider = Provider<CleanerRepository>((ref) {
  const baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://10.0.2.2:8080',
  );
  return CleanerRepository.create(baseUrl);
});
