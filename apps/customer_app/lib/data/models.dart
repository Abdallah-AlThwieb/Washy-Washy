import 'package:flutter/material.dart';

/// Plain data classes hand-written rather than generated.
///
/// The API shape is stable and small enough that freezed/json_serializable
/// codegen would add a build step for very little benefit — and `fromJson`
/// written by hand is where we get to be defensive about nulls coming back
/// from a server that is still evolving.

enum TimeWindow { morning, afternoon, evening, night }

extension TimeWindowX on TimeWindow {
  String get wire => switch (this) {
        TimeWindow.morning => 'MORNING',
        TimeWindow.afternoon => 'AFTERNOON',
        TimeWindow.evening => 'EVENING',
        TimeWindow.night => 'NIGHT',
      };

  static TimeWindow parse(String value) => switch (value.toUpperCase()) {
        'MORNING' => TimeWindow.morning,
        'AFTERNOON' => TimeWindow.afternoon,
        'EVENING' => TimeWindow.evening,
        _ => TimeWindow.night,
      };

  bool get isNight => this == TimeWindow.night;

  IconData get icon => switch (this) {
        TimeWindow.morning => Icons.wb_twilight,
        TimeWindow.afternoon => Icons.light_mode_outlined,
        TimeWindow.evening => Icons.wb_twilight_outlined,
        TimeWindow.night => Icons.bedtime_outlined,
      };
}

enum BookingStatus {
  draft,
  pendingPayment,
  scheduled,
  dispatching,
  assigned,
  enRoute,
  arrived,
  inProgress,
  awaitingProof,
  completed,
  cancelledByCustomer,
  cancelledByOps,
  failedUnreachable,
  expired;

  static BookingStatus parse(String value) => switch (value.toUpperCase()) {
        'DRAFT' => BookingStatus.draft,
        'PENDING_PAYMENT' => BookingStatus.pendingPayment,
        'SCHEDULED' => BookingStatus.scheduled,
        'DISPATCHING' => BookingStatus.dispatching,
        'ASSIGNED' => BookingStatus.assigned,
        'EN_ROUTE' => BookingStatus.enRoute,
        'ARRIVED' => BookingStatus.arrived,
        'IN_PROGRESS' => BookingStatus.inProgress,
        'AWAITING_PROOF' => BookingStatus.awaitingProof,
        'COMPLETED' => BookingStatus.completed,
        'CANCELLED_BY_CUSTOMER' => BookingStatus.cancelledByCustomer,
        'CANCELLED_BY_OPS' => BookingStatus.cancelledByOps,
        'FAILED_UNREACHABLE' => BookingStatus.failedUnreachable,
        _ => BookingStatus.expired,
      };

  /// Should the tracking map be live for this status?
  bool get isTrackable => const {
        BookingStatus.assigned,
        BookingStatus.enRoute,
        BookingStatus.arrived,
        BookingStatus.inProgress,
      }.contains(this);

  bool get isTerminal => const {
        BookingStatus.completed,
        BookingStatus.cancelledByCustomer,
        BookingStatus.cancelledByOps,
        BookingStatus.failedUnreachable,
        BookingStatus.expired,
      }.contains(this);

  bool get isCancellable => const {
        BookingStatus.draft,
        BookingStatus.pendingPayment,
        BookingStatus.scheduled,
        BookingStatus.dispatching,
        BookingStatus.assigned,
        BookingStatus.enRoute,
      }.contains(this);
}

// ── Vehicle ─────────────────────────────────────────────────────────────────

class Vehicle {
  const Vehicle({
    required this.id,
    required this.plateNumber,
    required this.make,
    required this.model,
    required this.colour,
    required this.sizeClass,
    this.year,
    this.isDefault = false,
  });

  final String id;
  final String plateNumber;
  final String make;
  final String model;
  final String colour;
  final String sizeClass;
  final int? year;
  final bool isDefault;

  String get label => '$colour $make $model${year != null ? ' $year' : ''}';

  factory Vehicle.fromJson(Map<String, dynamic> json) => Vehicle(
        id: json['id'] as String,
        plateNumber: json['plateNumber'] as String? ?? '',
        make: json['make'] as String? ?? '',
        model: json['model'] as String? ?? '',
        colour: json['color'] as String? ?? '',
        sizeClass: json['sizeClass'] as String? ?? 'SEDAN',
        year: json['year'] as int?,
        isDefault: json['isDefault'] as bool? ?? false,
      );
}

// ── Location ────────────────────────────────────────────────────────────────

class SavedLocation {
  const SavedLocation({
    required this.id,
    required this.label,
    required this.lat,
    required this.lng,
    this.addressLine,
    this.buildingName,
    this.parkingFloor,
    this.parkingSpot,
    this.hasWaterOutlet,
    this.hasPowerOutlet,
    this.isDefault = false,
    this.zoneId,
  });

  final String id;
  final String label;
  final double lat;
  final double lng;
  final String? addressLine;
  final String? buildingName;
  final String? parkingFloor;
  final String? parkingSpot;
  final bool? hasWaterOutlet;
  final bool? hasPowerOutlet;
  final bool isDefault;
  final String? zoneId;

  /// "Zara Tower B · B2 · Spot 14" — what the cleaner actually navigates by.
  String get parkingSummary =>
      [buildingName, parkingFloor, parkingSpot].where((p) => p != null && p.isNotEmpty).join(' · ');

  bool get isBookable => (parkingSpot ?? '').trim().isNotEmpty && zoneId != null;

  factory SavedLocation.fromJson(Map<String, dynamic> json) => SavedLocation(
        id: json['id'] as String,
        label: json['label'] as String? ?? '',
        lat: double.parse('${json['lat']}'),
        lng: double.parse('${json['lng']}'),
        addressLine: json['addressLine'] as String?,
        buildingName: json['buildingName'] as String?,
        parkingFloor: json['parkingFloor'] as String?,
        parkingSpot: json['parkingSpot'] as String?,
        hasWaterOutlet: json['hasWaterOutlet'] as bool?,
        hasPowerOutlet: json['hasPowerOutlet'] as bool?,
        isDefault: json['isDefault'] as bool? ?? false,
        zoneId: json['zoneId'] as String?,
      );
}

// ── Catalogue ───────────────────────────────────────────────────────────────

class ServicePackage {
  const ServicePackage({
    required this.id,
    required this.code,
    required this.nameEn,
    required this.nameAr,
    required this.durationMin,
    required this.fromPriceFils,
    required this.includesInterior,
    required this.includesWax,
    required this.includesTyreShine,
    this.descriptionEn,
    this.descriptionAr,
    this.priceFils,
  });

  final String id;
  final String code;
  final String nameEn;
  final String nameAr;
  final String? descriptionEn;
  final String? descriptionAr;
  final int durationMin;
  final int fromPriceFils;
  final int? priceFils;
  final bool includesInterior;
  final bool includesWax;
  final bool includesTyreShine;

  String name(bool arabic) => arabic ? nameAr : nameEn;
  String? description(bool arabic) => arabic ? descriptionAr : descriptionEn;

  factory ServicePackage.fromJson(Map<String, dynamic> json) {
    final includes = json['includes'] as Map<String, dynamic>? ?? const {};
    return ServicePackage(
      id: json['id'] as String,
      code: json['code'] as String? ?? '',
      nameEn: json['nameEn'] as String? ?? '',
      nameAr: json['nameAr'] as String? ?? '',
      descriptionEn: json['descriptionEn'] as String?,
      descriptionAr: json['descriptionAr'] as String?,
      durationMin: json['durationMin'] as int? ?? 30,
      fromPriceFils: json['fromPriceFils'] as int? ?? 0,
      priceFils: json['priceFils'] as int?,
      includesInterior: includes['interior'] as bool? ?? false,
      includesWax: includes['wax'] as bool? ?? false,
      includesTyreShine: includes['tyreShine'] as bool? ?? false,
    );
  }
}

// ── Availability ────────────────────────────────────────────────────────────

class WindowSlot {
  const WindowSlot({
    required this.window,
    required this.startUtc,
    required this.available,
    this.remainingSlots,
    this.reason,
  });

  final TimeWindow window;
  final DateTime startUtc;
  final bool available;
  final int? remainingSlots;

  /// CUTOFF_PASSED | FULL | NIGHT_DISABLED_IN_ZONE
  final String? reason;

  /// Surfaced as "only 2 left" to create honest urgency, not fake scarcity.
  bool get isScarce => remainingSlots != null && remainingSlots! > 0 && remainingSlots! <= 3;

  factory WindowSlot.fromJson(Map<String, dynamic> json) => WindowSlot(
        window: TimeWindowX.parse(json['window'] as String),
        startUtc: DateTime.parse(json['startUtc'] as String),
        available: json['available'] as bool? ?? false,
        remainingSlots: json['remainingSlots'] as int?,
        reason: json['reason'] as String?,
      );
}

class DayAvailability {
  const DayAvailability({required this.serviceDate, required this.windows});

  final DateTime serviceDate;
  final List<WindowSlot> windows;

  bool get hasAny => windows.any((w) => w.available);

  factory DayAvailability.fromJson(Map<String, dynamic> json) => DayAvailability(
        serviceDate: DateTime.parse(json['serviceDate'] as String),
        windows: (json['windows'] as List<dynamic>)
            .map((w) => WindowSlot.fromJson(w as Map<String, dynamic>))
            .toList(),
      );
}

// ── Quote ───────────────────────────────────────────────────────────────────

class QuoteLine {
  const QuoteLine({required this.key, required this.labelEn, required this.labelAr, required this.amountFils});

  final String key;
  final String labelEn;
  final String labelAr;
  final int amountFils;

  String label(bool arabic) => arabic ? labelAr : labelEn;
  bool get isDiscount => amountFils < 0;

  factory QuoteLine.fromJson(Map<String, dynamic> json) => QuoteLine(
        key: json['key'] as String? ?? '',
        labelEn: json['labelEn'] as String? ?? '',
        labelAr: json['labelAr'] as String? ?? '',
        amountFils: json['amountFils'] as int? ?? 0,
      );
}

class Quote {
  const Quote({
    required this.lines,
    required this.subtotalFils,
    required this.taxFils,
    required this.totalFils,
    required this.durationMin,
    required this.currency,
  });

  final List<QuoteLine> lines;
  final int subtotalFils;
  final int taxFils;
  final int totalFils;
  final int durationMin;
  final String currency;

  factory Quote.fromJson(Map<String, dynamic> json) => Quote(
        lines: (json['lines'] as List<dynamic>? ?? [])
            .map((l) => QuoteLine.fromJson(l as Map<String, dynamic>))
            .toList(),
        subtotalFils: json['subtotalFils'] as int? ?? 0,
        taxFils: json['taxFils'] as int? ?? 0,
        totalFils: json['totalFils'] as int? ?? 0,
        durationMin: json['durationMin'] as int? ?? 30,
        currency: json['currency'] as String? ?? 'JOD',
      );
}

// ── Booking ─────────────────────────────────────────────────────────────────

class Booking {
  const Booking({
    required this.id,
    required this.reference,
    required this.status,
    required this.window,
    required this.scheduledStart,
    required this.totalFils,
    required this.carLabel,
    required this.trackingToken,
    this.parkingSummary,
    this.etaMinutes,
    this.cleanerName,
    this.packageName,
    this.proofUrls = const [],
    this.rating,
  });

  final String id;
  final String reference;
  final BookingStatus status;
  final TimeWindow window;
  final DateTime scheduledStart;
  final int totalFils;
  final String carLabel;
  final String trackingToken;
  final String? parkingSummary;
  final int? etaMinutes;
  final String? cleanerName;
  final String? packageName;
  final List<String> proofUrls;
  final int? rating;

  bool get canReview => status == BookingStatus.completed && rating == null;

  factory Booking.fromJson(Map<String, dynamic> json) {
    final package = json['package'] as Map<String, dynamic>?;
    final cleaner = json['cleaner'] as Map<String, dynamic>?;
    final location = json['location'] as Map<String, dynamic>?;

    return Booking(
      id: json['id'] as String,
      reference: json['reference'] as String? ?? '',
      status: BookingStatus.parse(json['status'] as String? ?? 'EXPIRED'),
      window: TimeWindowX.parse(json['window'] as String? ?? 'NIGHT'),
      scheduledStart: DateTime.parse(json['scheduledStart'] as String),
      totalFils: json['totalFils'] as int? ?? 0,
      carLabel: json['snapshotCarLabel'] as String? ?? '',
      trackingToken: json['trackingToken'] as String? ?? '',
      parkingSummary: location == null
          ? json['snapshotParkingSpot'] as String?
          : [location['parkingFloor'], location['parkingSpot']]
              .where((p) => p != null && '$p'.isNotEmpty)
              .join(' · '),
      etaMinutes: json['etaMinutes'] as int?,
      cleanerName: (cleaner?['user'] as Map<String, dynamic>?)?['fullName'] as String?,
      packageName: package?['nameEn'] as String?,
      proofUrls: (json['proofs'] as List<dynamic>? ?? [])
          .map((p) => (p as Map<String, dynamic>)['url'] as String?)
          .whereType<String>()
          .toList(),
      rating: (json['review'] as Map<String, dynamic>?)?['rating'] as int?,
    );
  }
}

// ── Subscription ────────────────────────────────────────────────────────────

class SubscriptionSlot {
  const SubscriptionSlot({
    required this.id,
    required this.scheduledFor,
    required this.window,
    required this.status,
    required this.isFrozen,
    required this.minutesUntilFreeze,
    required this.canReschedule,
    this.bookingId,
  });

  final String id;
  final DateTime scheduledFor;
  final TimeWindow window;
  final String status;
  final bool isFrozen;
  final int minutesUntilFreeze;
  final bool canReschedule;
  final String? bookingId;

  /// "4h 12m" — drives the live countdown on the manage-plan screen.
  String get freezeCountdown {
    final h = minutesUntilFreeze ~/ 60;
    final m = minutesUntilFreeze % 60;
    return h > 0 ? '${h}h ${m}m' : '${m}m';
  }

  factory SubscriptionSlot.fromJson(Map<String, dynamic> json) => SubscriptionSlot(
        id: json['id'] as String,
        scheduledFor: DateTime.parse(json['scheduledFor'] as String),
        window: TimeWindowX.parse(json['window'] as String? ?? 'NIGHT'),
        status: json['status'] as String? ?? 'PLANNED',
        isFrozen: json['isFrozen'] as bool? ?? false,
        minutesUntilFreeze: json['minutesUntilFreeze'] as int? ?? 0,
        canReschedule: json['canReschedule'] as bool? ?? false,
        bookingId: (json['booking'] as Map<String, dynamic>?)?['id'] as String?,
      );
}

class SubscriptionPlan {
  const SubscriptionPlan({
    required this.id,
    required this.tier,
    required this.nameEn,
    required this.nameAr,
    required this.monthlyPriceFils,
    required this.washesPerMonth,
    required this.freeReschedules,
    required this.nightIncluded,
    this.includedPackages = const [],
  });

  final String id;
  final String tier;
  final String nameEn;
  final String nameAr;
  final int monthlyPriceFils;
  final int washesPerMonth;
  final int freeReschedules;
  final bool nightIncluded;
  final List<String> includedPackages;

  String name(bool arabic) => arabic ? nameAr : nameEn;
  bool get isVip => tier == 'PREMIUM_VIP';
  int get pricePerWashFils => washesPerMonth == 0 ? 0 : monthlyPriceFils ~/ washesPerMonth;

  factory SubscriptionPlan.fromJson(Map<String, dynamic> json) => SubscriptionPlan(
        id: json['id'] as String,
        tier: json['tier'] as String? ?? 'BASIC',
        nameEn: json['nameEn'] as String? ?? '',
        nameAr: json['nameAr'] as String? ?? '',
        monthlyPriceFils: json['monthlyPriceFils'] as int? ?? 0,
        washesPerMonth: json['washesPerMonth'] as int? ?? 4,
        freeReschedules: json['freeReschedules'] as int? ?? 2,
        nightIncluded: json['nightIncluded'] as bool? ?? true,
        includedPackages: (json['packages'] as List<dynamic>? ?? [])
            .map((p) => ((p as Map<String, dynamic>)['package']
                as Map<String, dynamic>?)?['nameEn'] as String?)
            .whereType<String>()
            .toList(),
      );
}
