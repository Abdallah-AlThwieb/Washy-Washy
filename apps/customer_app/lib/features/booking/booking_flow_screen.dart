import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/l10n/strings.dart';
import '../../core/network/api_exception.dart';
import '../../core/network/id_gen.dart';
import '../../core/theme/app_theme.dart';
import '../../data/models.dart';
import '../../data/repository.dart';
import 'window_picker.dart';
import 'utility_question.dart';
import 'quote_summary.dart';

/// The booking flow.
///
/// Five steps, one screen, no navigation stack: vehicle → package → location →
/// time → confirm. Keeping it in one route means "back" never loses state and
/// the user can jump between steps freely once they have been visited.
///
/// The idempotency key is minted once when the flow opens and reused for every
/// create attempt, so a user who taps Confirm twice on a bad connection ends up
/// with exactly one booking.
class BookingFlowScreen extends ConsumerStatefulWidget {
  const BookingFlowScreen({super.key});

  @override
  ConsumerState<BookingFlowScreen> createState() => _BookingFlowScreenState();
}

class _BookingFlowScreenState extends ConsumerState<BookingFlowScreen> {
  final _idempotencyKey = newId();
  final _pageController = PageController();

  int _step = 0;

  Vehicle? _vehicle;
  ServicePackage? _package;
  SavedLocation? _location;
  DateTime? _serviceDate;
  TimeWindow? _window;
  bool? _hasWater;
  bool? _hasPower;
  String _promoCode = '';
  String _note = '';

  Quote? _quote;
  bool _quoting = false;
  bool _submitting = false;
  String? _error;

  static const _stepCount = 5;

  @override
  void dispose() {
    _pageController.dispose();
    super.dispose();
  }

  bool get _canAdvance => switch (_step) {
        0 => _vehicle != null,
        1 => _package != null,
        2 => _location != null && _location!.isBookable,
        3 => _serviceDate != null && _window != null,
        _ => _quote != null,
      };

  void _goTo(int step) {
    if (step < 0 || step >= _stepCount) return;
    setState(() => _step = step);
    _pageController.animateToPage(
      step,
      duration: const Duration(milliseconds: 260),
      curve: Curves.easeOutCubic,
    );
    // Entering the confirm step is what triggers pricing — quoting earlier
    // would fire a request on every tweak of an earlier step.
    if (step == 4) _refreshQuote();
  }

  Future<void> _refreshQuote() async {
    if (_vehicle == null || _package == null || _location == null || _window == null) return;

    setState(() {
      _quoting = true;
      _error = null;
    });

    try {
      final quote = await ref.read(repositoryProvider).quote(
            vehicleId: _vehicle!.id,
            locationId: _location!.id,
            packageId: _package!.id,
            window: _window!,
            siteWaterAvailable: _hasWater,
            sitePowerAvailable: _hasPower,
            promoCode: _promoCode,
          );
      if (mounted) setState(() => _quote = quote);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          _error = e.message;
          // A rejected promo must not block checkout — drop it and re-quote
          // clean so the user can still pay.
          if (e.code.startsWith('PROMO_')) _promoCode = '';
        });
      }
    } finally {
      if (mounted) setState(() => _quoting = false);
    }
  }

  Future<void> _confirm() async {
    if (_submitting || _quote == null) return;

    setState(() {
      _submitting = true;
      _error = null;
    });

    try {
      final booking = await ref.read(repositoryProvider).createBooking(
            vehicleId: _vehicle!.id,
            locationId: _location!.id,
            packageId: _package!.id,
            window: _window!,
            serviceDate: _serviceDate,
            siteWaterAvailable: _hasWater,
            sitePowerAvailable: _hasPower,
            promoCode: _promoCode,
            customerNote: _note,
            idempotencyKey: _idempotencyKey,
          );

      if (!mounted) return;
      // Booking exists as a DRAFT; payment is the next screen.
      context.pushReplacement('/bookings/${booking.id}');
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.message);

      // Route the user back to the step that can actually fix the problem.
      switch (e.code) {
        case 'PARKING_DETAIL_REQUIRED':
        case 'OUT_OF_SERVICE_AREA':
          _goTo(2);
        case 'SLOT_FULL':
        case 'WINDOW_CLOSED':
        case 'NIGHT_NOT_AVAILABLE_IN_ZONE':
          _goTo(3);
        default:
          break;
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      appBar: AppBar(
        leading: BackButton(onPressed: () => _step == 0 ? context.pop() : _goTo(_step - 1)),
        title: Text(s.bookAWash),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(4),
          child: LinearProgressIndicator(
            value: (_step + 1) / _stepCount,
            minHeight: 4,
            backgroundColor: theme.colorScheme.outline.withValues(alpha: 0.3),
          ),
        ),
      ),
      body: Column(
        children: [
          Expanded(
            child: PageView(
              controller: _pageController,
              physics: const NeverScrollableScrollPhysics(),
              children: [
                _VehicleStep(
                  selected: _vehicle,
                  onSelect: (v) {
                    setState(() {
                      _vehicle = v;
                      // Size class changes pricing, so a cached package price
                      // is no longer valid.
                      _quote = null;
                    });
                    _goTo(1);
                  },
                ),
                _PackageStep(
                  sizeClass: _vehicle?.sizeClass,
                  selected: _package,
                  onSelect: (p) {
                    setState(() => _package = p);
                    _goTo(2);
                  },
                ),
                _LocationStep(
                  selected: _location,
                  onSelect: (l) {
                    setState(() {
                      _location = l;
                      _hasWater = l.hasWaterOutlet;
                      _hasPower = l.hasPowerOutlet;
                      // Availability is per-location, so the chosen slot may
                      // not exist at the new address.
                      _serviceDate = null;
                      _window = null;
                    });
                    _goTo(3);
                  },
                ),
                _TimeStep(
                  locationId: _location?.id,
                  serviceDate: _serviceDate,
                  window: _window,
                  onSelect: (date, window) {
                    setState(() {
                      _serviceDate = date;
                      _window = window;
                    });
                  },
                ),
                _ConfirmStep(
                  quote: _quote,
                  quoting: _quoting,
                  window: _window,
                  location: _location,
                  hasWater: _hasWater,
                  hasPower: _hasPower,
                  promoCode: _promoCode,
                  onUtilityChanged: (water, power) {
                    setState(() {
                      _hasWater = water;
                      _hasPower = power;
                    });
                    _refreshQuote();
                  },
                  onPromoChanged: (code) {
                    setState(() => _promoCode = code);
                    _refreshQuote();
                  },
                  onNoteChanged: (note) => _note = note,
                ),
              ],
            ),
          ),

          if (_error != null)
            Container(
              width: double.infinity,
              color: theme.colorScheme.error.withValues(alpha: 0.12),
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
              child: Row(
                children: [
                  Icon(Icons.error_outline, size: 18, color: theme.colorScheme.error),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(_error!,
                        style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.error)),
                  ),
                ],
              ),
            ),

          SafeArea(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 12),
              child: FilledButton(
                onPressed: !_canAdvance || _submitting
                    ? null
                    : _step == _stepCount - 1
                        ? _confirm
                        : () => _goTo(_step + 1),
                child: _submitting
                    ? SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(strokeWidth: 2.5, color: Theme.of(context).colorScheme.onPrimary),
                      )
                    : Text(_step == _stepCount - 1 ? s.confirm : s.next),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ── Step 1: vehicle ─────────────────────────────────────────────────────────

class _VehicleStep extends ConsumerWidget {
  const _VehicleStep({required this.selected, required this.onSelect});

  final Vehicle? selected;
  final ValueChanged<Vehicle> onSelect;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);

    return FutureBuilder<List<Vehicle>>(
      future: ref.read(repositoryProvider).vehicles(),
      builder: (context, snapshot) {
        if (!snapshot.hasData) return const Center(child: CircularProgressIndicator());
        final vehicles = snapshot.data!;

        return ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text(s.chooseVehicle, style: Theme.of(context).textTheme.headlineSmall),
            const SizedBox(height: 16),
            ...vehicles.map(
              (v) => Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: _SelectableCard(
                  selected: selected?.id == v.id,
                  onTap: () => onSelect(v),
                  leading: const Icon(Icons.directions_car_outlined),
                  title: v.label,
                  subtitle: '${v.plateNumber} · ${v.sizeClass}',
                ),
              ),
            ),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              onPressed: () => context.push('/vehicles/add'),
              icon: const Icon(Icons.add),
              label: Text(s.addVehicle),
            ),
          ],
        );
      },
    );
  }
}

// ── Step 2: package ─────────────────────────────────────────────────────────

class _PackageStep extends ConsumerWidget {
  const _PackageStep({required this.sizeClass, required this.selected, required this.onSelect});

  final String? sizeClass;
  final ServicePackage? selected;
  final ValueChanged<ServicePackage> onSelect;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);
    final theme = Theme.of(context);

    return FutureBuilder<List<ServicePackage>>(
      future: ref.read(repositoryProvider).packages(sizeClass: sizeClass),
      builder: (context, snapshot) {
        if (!snapshot.hasData) return const Center(child: CircularProgressIndicator());

        return ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text(s.choosePackage, style: theme.textTheme.headlineSmall),
            const SizedBox(height: 16),
            ...snapshot.data!.map((p) {
              final price = p.priceFils ?? p.fromPriceFils;
              return Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: _SelectableCard(
                  selected: selected?.id == p.id,
                  onTap: () => onSelect(p),
                  leading: const Icon(Icons.local_car_wash_outlined),
                  title: p.name(s.isArabic),
                  subtitle: p.description(s.isArabic) ?? '',
                  trailing: Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(formatFils(price, arabic: s.isArabic),
                          style: theme.textTheme.titleMedium),
                      Text('${p.durationMin} ${s.isArabic ? "دقيقة" : "min"}',
                          style: theme.textTheme.bodySmall),
                    ],
                  ),
                  badges: [
                    if (p.includesInterior) s.isArabic ? 'داخلي' : 'Interior',
                    if (p.includesWax) s.isArabic ? 'شمع' : 'Wax',
                    if (p.includesTyreShine) s.isArabic ? 'إطارات' : 'Tyres',
                  ],
                ),
              );
            }),
          ],
        );
      },
    );
  }
}

// ── Step 3: location ────────────────────────────────────────────────────────

class _LocationStep extends ConsumerWidget {
  const _LocationStep({required this.selected, required this.onSelect});

  final SavedLocation? selected;
  final ValueChanged<SavedLocation> onSelect;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);
    final theme = Theme.of(context);

    return FutureBuilder<List<SavedLocation>>(
      future: ref.read(repositoryProvider).locations(),
      builder: (context, snapshot) {
        if (!snapshot.hasData) return const Center(child: CircularProgressIndicator());

        return ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text(s.chooseLocation, style: theme.textTheme.headlineSmall),
            const SizedBox(height: 16),
            ...snapshot.data!.map(
              (l) => Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: _SelectableCard(
                  selected: selected?.id == l.id,
                  onTap: l.isBookable ? () => onSelect(l) : null,
                  leading: const Icon(Icons.location_on_outlined),
                  title: l.label,
                  subtitle: l.parkingSummary.isEmpty
                      ? (l.addressLine ?? '')
                      : l.parkingSummary,
                  // A location without a spot number cannot be dispatched to,
                  // so say why instead of silently disabling the row.
                  warning: l.isBookable
                      ? null
                      : (l.zoneId == null
                          ? (s.isArabic ? 'خارج نطاق الخدمة' : 'Outside our service area')
                          : s.parkingSpotWhy),
                ),
              ),
            ),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              onPressed: () => context.push('/locations/pin'),
              icon: const Icon(Icons.add_location_alt_outlined),
              label: Text(s.isArabic ? 'إضافة موقع' : 'Add a location'),
            ),
          ],
        );
      },
    );
  }
}

// ── Step 4: time ────────────────────────────────────────────────────────────

class _TimeStep extends ConsumerWidget {
  const _TimeStep({
    required this.locationId,
    required this.serviceDate,
    required this.window,
    required this.onSelect,
  });

  final String? locationId;
  final DateTime? serviceDate;
  final TimeWindow? window;
  final void Function(DateTime, TimeWindow) onSelect;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);
    if (locationId == null) return const SizedBox.shrink();

    return FutureBuilder<List<DayAvailability>>(
      future: ref.read(repositoryProvider).availability(
            locationId: locationId!,
            from: DateTime.now(),
          ),
      builder: (context, snapshot) {
        if (!snapshot.hasData) return const Center(child: CircularProgressIndicator());

        return SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(s.chooseTime, style: Theme.of(context).textTheme.headlineSmall),
              const SizedBox(height: 16),
              WindowPicker(
                days: snapshot.data!,
                selectedDate: serviceDate,
                selectedWindow: window,
                onSelect: onSelect,
              ),
            ],
          ),
        );
      },
    );
  }
}

// ── Step 5: confirm ─────────────────────────────────────────────────────────

class _ConfirmStep extends StatelessWidget {
  const _ConfirmStep({
    required this.quote,
    required this.quoting,
    required this.window,
    required this.location,
    required this.hasWater,
    required this.hasPower,
    required this.promoCode,
    required this.onUtilityChanged,
    required this.onPromoChanged,
    required this.onNoteChanged,
  });

  final Quote? quote;
  final bool quoting;
  final TimeWindow? window;
  final SavedLocation? location;
  final bool? hasWater;
  final bool? hasPower;
  final String promoCode;
  final void Function(bool?, bool?) onUtilityChanged;
  final ValueChanged<String> onPromoChanged;
  final ValueChanged<String> onNoteChanged;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);

    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        if (window?.isNight ?? false) ...[
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: AppTheme.nightAccent.withValues(alpha: 0.14),
              borderRadius: BorderRadius.circular(16),
            ),
            child: Row(
              children: [
                const Icon(Icons.bedtime_outlined, color: AppTheme.nightAccent),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(s.nightExplainer,
                      style: Theme.of(context).textTheme.bodyMedium),
                ),
              ],
            ),
          ),
          const SizedBox(height: 20),
        ],

        UtilityQuestion(
          hasWater: hasWater,
          hasPower: hasPower,
          onChanged: onUtilityChanged,
        ),
        const SizedBox(height: 24),

        QuoteSummary(
          quote: quote,
          loading: quoting,
          promoCode: promoCode,
          onPromoChanged: onPromoChanged,
        ),
        const SizedBox(height: 20),

        TextField(
          maxLines: 3,
          maxLength: 500,
          onChanged: onNoteChanged,
          decoration: InputDecoration(
            labelText: s.isArabic ? 'ملاحظة للفني' : 'Note for the cleaner',
            hintText: s.isArabic
                ? 'مثال: السيارة خلف الكيا السوداء قرب المصعد'
                : 'e.g. behind the black Kia, near the lift',
            alignLabelWithHint: true,
          ),
        ),
      ],
    );
  }
}

// ── Shared card ─────────────────────────────────────────────────────────────

class _SelectableCard extends StatelessWidget {
  const _SelectableCard({
    required this.selected,
    required this.title,
    this.subtitle,
    this.leading,
    this.trailing,
    this.onTap,
    this.warning,
    this.badges = const [],
  });

  final bool selected;
  final String title;
  final String? subtitle;
  final Widget? leading;
  final Widget? trailing;
  final VoidCallback? onTap;
  final String? warning;
  final List<String> badges;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final disabled = onTap == null;

    return Opacity(
      opacity: disabled ? 0.6 : 1,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(20),
          child: Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: selected
                  ? theme.colorScheme.primary.withValues(alpha: 0.12)
                  : theme.colorScheme.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(
                color: selected
                    ? theme.colorScheme.primary
                    : theme.colorScheme.outline.withValues(alpha: 0.6),
                width: selected ? 2 : 1,
              ),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (leading != null) ...[
                  IconTheme(
                    data: IconThemeData(color: theme.colorScheme.primary, size: 24),
                    child: leading!,
                  ),
                  const SizedBox(width: 14),
                ],
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title, style: theme.textTheme.titleMedium),
                      if (subtitle != null && subtitle!.isNotEmpty) ...[
                        const SizedBox(height: 3),
                        Text(
                          subtitle!,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: theme.colorScheme.onSurface.withValues(alpha: 0.68),
                          ),
                        ),
                      ],
                      if (badges.isNotEmpty) ...[
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: badges
                              .map((b) => Container(
                                    padding:
                                        const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                    decoration: BoxDecoration(
                                      color: theme.colorScheme.secondary.withValues(alpha: 0.16),
                                      borderRadius: BorderRadius.circular(8),
                                    ),
                                    child: Text(b, style: theme.textTheme.bodySmall),
                                  ))
                              .toList(),
                        ),
                      ],
                      if (warning != null) ...[
                        const SizedBox(height: 8),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Icon(Icons.info_outline, size: 15, color: AppTheme.warning),
                            const SizedBox(width: 6),
                            Expanded(
                              child: Text(warning!,
                                  style: theme.textTheme.bodySmall
                                      ?.copyWith(color: AppTheme.warning)),
                            ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
                if (trailing != null) ...[const SizedBox(width: 12), trailing!],
                if (selected && trailing == null)
                  Icon(Icons.check_circle, color: theme.colorScheme.primary),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
