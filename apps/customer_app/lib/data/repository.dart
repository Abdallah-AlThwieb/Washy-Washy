import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/network/api_client.dart';
import 'models.dart';

final apiClientProvider = Provider<ApiClient>((ref) {
  final client = ApiClient.create();
  ref.onDispose(() => client.raw.close());
  return client;
});

final repositoryProvider = Provider<WashyRepository>(
  (ref) => WashyRepository(ref.watch(apiClientProvider)),
);

/// One typed surface over the API.
///
/// Screens never touch Dio directly — that keeps request shapes in one place
/// and means an endpoint rename is a single-file change.
class WashyRepository {
  const WashyRepository(this._api);

  final ApiClient _api;

  // ── Auth ─────────────────────────────────────────────────────────────────

  Future<({String challengeId, int expiresIn, String? devCode})> requestOtp(String phone) async {
    final data = await _api.post<Map<String, dynamic>>(
      '/api/v1/auth/otp/request',
      data: {'phone': phone},
      skipAuth: true,
    );
    return (
      challengeId: data['challengeId'] as String,
      expiresIn: data['expiresInSeconds'] as int? ?? 300,
      devCode: data['devCode'] as String?,
    );
  }

  Future<Map<String, dynamic>> verifyOtp({
    required String challengeId,
    required String code,
    String? deviceId,
  }) async {
    final data = await _api.post<Map<String, dynamic>>(
      '/api/v1/auth/otp/verify',
      data: {'challengeId': challengeId, 'code': code, if (deviceId != null) 'deviceId': deviceId},
      skipAuth: true,
    );
    await _api.saveTokens(
      accessToken: data['accessToken'] as String,
      refreshToken: data['refreshToken'] as String,
    );
    return data['user'] as Map<String, dynamic>;
  }

  Future<void> signOut() async {
    // Best effort: if the network is down we still clear locally, otherwise the
    // user is stuck "signed in" with a session they cannot use.
    try {
      await _api.post('/api/v1/auth/logout');
    } catch (_) {}
    await _api.clearTokens();
  }

  Future<bool> hasSession() => _api.hasSession;

  Future<Map<String, dynamic>> profile() =>
      _api.get<Map<String, dynamic>>('/api/v1/users/me');

  Future<void> registerDevice({required String fcmToken, required String platform}) =>
      _api.post('/api/v1/auth/devices', data: {'fcmToken': fcmToken, 'platform': platform});

  // ── Catalogue ────────────────────────────────────────────────────────────

  Future<List<ServicePackage>> packages({String? sizeClass}) async {
    final data = await _api.get<List<dynamic>>(
      '/api/v1/catalog/packages',
      query: sizeClass == null ? null : {'sizeClass': sizeClass},
      skipAuth: true,
    );
    return data.map((p) => ServicePackage.fromJson(p as Map<String, dynamic>)).toList();
  }

  Future<List<SubscriptionPlan>> plans() async {
    final data = await _api.get<List<dynamic>>('/api/v1/subscriptions/plans', skipAuth: true);
    return data.map((p) => SubscriptionPlan.fromJson(p as Map<String, dynamic>)).toList();
  }

  // ── Vehicles ─────────────────────────────────────────────────────────────

  Future<List<Vehicle>> vehicles() async {
    final data = await _api.get<List<dynamic>>('/api/v1/vehicles');
    return data.map((v) => Vehicle.fromJson(v as Map<String, dynamic>)).toList();
  }

  Future<Vehicle> addVehicle({
    required String plateNumber,
    required String make,
    required String model,
    required String color,
    int? year,
    String? sizeClass,
  }) async {
    final data = await _api.post<Map<String, dynamic>>('/api/v1/vehicles', data: {
      'plateNumber': plateNumber,
      'make': make,
      'model': model,
      'color': color,
      if (year != null) 'year': year,
      if (sizeClass != null) 'sizeClass': sizeClass,
    });
    return Vehicle.fromJson(data);
  }

  // ── Locations ────────────────────────────────────────────────────────────

  Future<List<SavedLocation>> locations() async {
    final data = await _api.get<List<dynamic>>('/api/v1/locations');
    return data.map((l) => SavedLocation.fromJson(l as Map<String, dynamic>)).toList();
  }

  Future<SavedLocation> addLocation({
    required String label,
    required double lat,
    required double lng,
    required String parkingSpot,
    String? parkingFloor,
    String? addressLine,
    String? buildingName,
    String? accessNotes,
    bool? hasWaterOutlet,
    bool? hasPowerOutlet,
  }) async {
    final data = await _api.post<Map<String, dynamic>>('/api/v1/locations', data: {
      'label': label,
      'lat': lat,
      'lng': lng,
      'parkingSpot': parkingSpot,
      if (parkingFloor != null) 'parkingFloor': parkingFloor,
      if (addressLine != null) 'addressLine': addressLine,
      if (buildingName != null) 'buildingName': buildingName,
      if (accessNotes != null) 'accessNotes': accessNotes,
      if (hasWaterOutlet != null) 'hasWaterOutlet': hasWaterOutlet,
      if (hasPowerOutlet != null) 'hasPowerOutlet': hasPowerOutlet,
    });
    return SavedLocation.fromJson(data);
  }

  /// Pre-flight check so the map can grey out uncovered areas before the user
  /// invests effort filling in parking details.
  Future<bool> isServiceable(double lat, double lng) async {
    final data = await _api.get<Map<String, dynamic>>(
      '/api/v1/zones/check',
      query: {'lat': lat, 'lng': lng},
      skipAuth: true,
    );
    return data['serviceable'] as bool? ?? false;
  }

  // ── Availability & quoting ───────────────────────────────────────────────

  Future<List<DayAvailability>> availability({
    required String locationId,
    required DateTime from,
    int days = 7,
  }) async {
    final data = await _api.get<List<dynamic>>('/api/v1/bookings/availability', query: {
      'locationId': locationId,
      'from': from.toIso8601String().split('T').first,
      'days': days,
    });
    return data.map((d) => DayAvailability.fromJson(d as Map<String, dynamic>)).toList();
  }

  Future<Quote> quote({
    required String vehicleId,
    required String locationId,
    required String packageId,
    required TimeWindow window,
    bool isInstant = false,
    bool? siteWaterAvailable,
    bool? sitePowerAvailable,
    String? promoCode,
  }) async {
    final data = await _api.post<Map<String, dynamic>>('/api/v1/bookings/quote', data: {
      'vehicleId': vehicleId,
      'locationId': locationId,
      'packageId': packageId,
      'window': window.wire,
      'isInstant': isInstant,
      if (siteWaterAvailable != null) 'siteWaterAvailable': siteWaterAvailable,
      if (sitePowerAvailable != null) 'sitePowerAvailable': sitePowerAvailable,
      if (promoCode != null && promoCode.isNotEmpty) 'promoCode': promoCode,
    });
    return Quote.fromJson(data);
  }

  // ── Bookings ─────────────────────────────────────────────────────────────

  /// Creates the booking. `idempotencyKey` is supplied by the caller and kept
  /// stable across retries of the *same* attempt, so a flaky connection cannot
  /// produce two bookings.
  Future<Booking> createBooking({
    required String vehicleId,
    required String locationId,
    required String packageId,
    required TimeWindow window,
    required String idempotencyKey,
    DateTime? serviceDate,
    bool isInstant = false,
    bool? siteWaterAvailable,
    bool? sitePowerAvailable,
    String? promoCode,
    String? customerNote,
  }) async {
    final data = await _api.post<Map<String, dynamic>>(
      '/api/v1/bookings',
      idempotencyKey: idempotencyKey,
      data: {
        'vehicleId': vehicleId,
        'locationId': locationId,
        'packageId': packageId,
        'window': window.wire,
        'isInstant': isInstant,
        if (serviceDate != null) 'serviceDate': serviceDate.toIso8601String().split('T').first,
        if (siteWaterAvailable != null) 'siteWaterAvailable': siteWaterAvailable,
        if (sitePowerAvailable != null) 'sitePowerAvailable': sitePowerAvailable,
        if (promoCode != null && promoCode.isNotEmpty) 'promoCode': promoCode,
        if (customerNote != null && customerNote.isNotEmpty) 'customerNote': customerNote,
      },
    );
    return Booking.fromJson(data);
  }

  Future<List<Booking>> myBookings({List<String>? statuses}) async {
    final data = await _api.get<Map<String, dynamic>>(
      '/api/v1/bookings',
      query: statuses == null ? null : {'status': statuses.join(',')},
    );
    return (data['items'] as List<dynamic>)
        .map((b) => Booking.fromJson(b as Map<String, dynamic>))
        .toList();
  }

  Future<Booking> booking(String id) async {
    final data = await _api.get<Map<String, dynamic>>('/api/v1/bookings/$id');
    return Booking.fromJson(data);
  }

  Future<Map<String, dynamic>> trackByToken(String token) =>
      _api.get<Map<String, dynamic>>('/api/v1/bookings/track/$token', skipAuth: true);

  Future<({int feeFils, int refundFils, String policy})> cancelBooking(
    String id, {
    String? reason,
  }) async {
    final data = await _api.post<Map<String, dynamic>>(
      '/api/v1/bookings/$id/cancel',
      data: {if (reason != null) 'reason': reason},
    );
    return (
      feeFils: data['feeFils'] as int? ?? 0,
      refundFils: data['refundFils'] as int? ?? 0,
      policy: data['policy'] as String? ?? '',
    );
  }

  Future<List<Map<String, dynamic>>> proofs(String bookingId) async {
    final data = await _api.get<List<dynamic>>('/api/v1/proofs/bookings/$bookingId');
    return data.cast<Map<String, dynamic>>();
  }

  Future<void> review(String bookingId, {required int rating, String? comment, List<String>? tags}) =>
      _api.post('/api/v1/reviews/bookings/$bookingId', data: {
        'rating': rating,
        if (comment != null) 'comment': comment,
        if (tags != null) 'tags': tags,
      });

  // ── Payments ─────────────────────────────────────────────────────────────

  Future<List<Map<String, dynamic>>> paymentMethods() async {
    final data = await _api.get<List<dynamic>>('/api/v1/payments/methods', skipAuth: true);
    return data.cast<Map<String, dynamic>>();
  }

  Future<
      ({
        String paymentId,
        String status,
        bool requiresAction,
        String? checkoutId,
        String? redirectUrl,
      })> checkout({
    required String provider,
    required String idempotencyKey,
    String? bookingId,
    String? subscriptionId,
    int? topUpFils,
    bool saveCard = false,
  }) async {
    final data = await _api.post<Map<String, dynamic>>(
      '/api/v1/payments/checkout',
      idempotencyKey: idempotencyKey,
      data: {
        'provider': provider,
        if (bookingId != null) 'bookingId': bookingId,
        if (subscriptionId != null) 'subscriptionId': subscriptionId,
        if (topUpFils != null) 'topUpFils': topUpFils,
        'saveCard': saveCard,
      },
    );
    return (
      paymentId: data['paymentId'] as String,
      status: data['status'] as String,
      requiresAction: data['requiresAction'] as bool? ?? false,
      checkoutId: data['checkoutId'] as String?,
      redirectUrl: data['redirectUrl'] as String?,
    );
  }

  /// Poll after returning from 3-D Secure. The redirect is not trusted as
  /// proof of payment; this asks the server, which asks the gateway.
  Future<String> confirmPayment(String paymentId) async {
    final data = await _api.post<Map<String, dynamic>>('/api/v1/payments/$paymentId/confirm');
    return data['status'] as String;
  }

  Future<({int balanceFils, List<Map<String, dynamic>> entries})> wallet() async {
    final data = await _api.get<Map<String, dynamic>>('/api/v1/wallet');
    return (
      balanceFils: data['balanceFils'] as int? ?? 0,
      entries: (data['entries'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>(),
    );
  }

  // ── Subscriptions ────────────────────────────────────────────────────────

  Future<List<Map<String, dynamic>>> mySubscriptions() async {
    final data = await _api.get<List<dynamic>>('/api/v1/subscriptions');
    return data.cast<Map<String, dynamic>>();
  }

  Future<String> subscribe({
    required String planId,
    required String vehicleId,
    required String locationId,
    required int preferredDow,
    required TimeWindow preferredWindow,
    required String idempotencyKey,
  }) async {
    final data = await _api.post<Map<String, dynamic>>(
      '/api/v1/subscriptions',
      idempotencyKey: idempotencyKey,
      data: {
        'planId': planId,
        'vehicleId': vehicleId,
        'locationId': locationId,
        'preferredDow': preferredDow,
        'preferredWindow': preferredWindow.wire,
      },
    );
    return data['id'] as String;
  }

  Future<List<SubscriptionSlot>> slots(String subscriptionId) async {
    final data = await _api.get<List<dynamic>>('/api/v1/subscriptions/$subscriptionId/slots');
    return data.map((s) => SubscriptionSlot.fromJson(s as Map<String, dynamic>)).toList();
  }

  Future<void> rescheduleSlot(
    String slotId, {
    DateTime? serviceDate,
    TimeWindow? window,
    String? locationId,
    bool acceptFee = false,
  }) =>
      _api.patch('/api/v1/subscriptions/slots/$slotId', data: {
        if (serviceDate != null) 'serviceDate': serviceDate.toIso8601String().split('T').first,
        if (window != null) 'window': window.wire,
        if (locationId != null) 'locationId': locationId,
        'acceptFee': acceptFee,
      });

  Future<void> skipSlot(String slotId) =>
      _api.post('/api/v1/subscriptions/slots/$slotId/skip');

  Future<void> pausePlan(String subscriptionId, {DateTime? resumeAt}) =>
      _api.post('/api/v1/subscriptions/$subscriptionId/pause', data: {
        if (resumeAt != null) 'resumeAt': resumeAt.toIso8601String(),
      });

  Future<void> resumePlan(String subscriptionId) =>
      _api.post('/api/v1/subscriptions/$subscriptionId/resume');

  Future<Map<String, dynamic>> cancelPlan(
    String subscriptionId, {
    String? reason,
    bool immediate = false,
  }) =>
      _api.post<Map<String, dynamic>>('/api/v1/subscriptions/$subscriptionId/cancel', data: {
        if (reason != null) 'reason': reason,
        'immediate': immediate,
      });

  // ── Notifications ────────────────────────────────────────────────────────

  Future<({List<Map<String, dynamic>> items, int unread})> inbox() async {
    final data = await _api.get<Map<String, dynamic>>('/api/v1/notifications');
    return (
      items: (data['items'] as List<dynamic>).cast<Map<String, dynamic>>(),
      unread: data['unread'] as int? ?? 0,
    );
  }

  Future<void> markNotificationsRead() => _api.patch('/api/v1/notifications/read');
}
