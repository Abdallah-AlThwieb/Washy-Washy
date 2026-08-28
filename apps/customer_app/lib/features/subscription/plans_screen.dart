import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/l10n/strings.dart';
import '../../core/network/api_exception.dart';
import '../../core/network/id_gen.dart';
import '../../core/theme/app_theme.dart';
import '../../data/models.dart';
import '../../data/repository.dart';

/// Plan selection.
///
/// The comparison leads with per-wash price rather than monthly price, because
/// that is the number that makes the saving legible: "6.000 a wash instead of
/// 7.000" lands harder than "24.000 a month".
class PlansScreen extends ConsumerStatefulWidget {
  const PlansScreen({super.key});

  @override
  ConsumerState<PlansScreen> createState() => _PlansScreenState();
}

class _PlansScreenState extends ConsumerState<PlansScreen> {
  SubscriptionPlan? _selected;
  Vehicle? _vehicle;
  SavedLocation? _location;
  int _dayOfWeek = 5; // Friday — the Jordanian weekend, so the car is home.
  TimeWindow _window = TimeWindow.night;
  bool _submitting = false;
  String? _error;

  Future<void> _subscribe() async {
    if (_selected == null || _vehicle == null || _location == null) return;

    setState(() {
      _submitting = true;
      _error = null;
    });

    try {
      final subscriptionId = await ref.read(repositoryProvider).subscribe(
            planId: _selected!.id,
            vehicleId: _vehicle!.id,
            locationId: _location!.id,
            preferredDow: _dayOfWeek,
            preferredWindow: _window,
            idempotencyKey: newId(),
          );

      // The plan is PENDING_PAYMENT until the first charge settles; the manage
      // screen shows that state and offers the payment step.
      if (mounted) context.pushReplacement('/plans/$subscriptionId/manage');
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);
    final repo = ref.read(repositoryProvider);

    return Scaffold(
      appBar: AppBar(title: Text(s.plans)),
      body: FutureBuilder<List<SubscriptionPlan>>(
        future: repo.plans(),
        builder: (context, snapshot) {
          if (!snapshot.hasData) return const Center(child: CircularProgressIndicator());

          return ListView(
            padding: const EdgeInsets.all(20),
            children: [
              ...snapshot.data!.map(
                (plan) => Padding(
                  padding: const EdgeInsets.only(bottom: 14),
                  child: _PlanCard(
                    plan: plan,
                    selected: _selected?.id == plan.id,
                    onTap: () => setState(() => _selected = plan),
                  ),
                ),
              ),

              if (_selected != null) ...[
                const SizedBox(height: 8),
                Text(s.isArabic ? 'اختر يومك المفضل' : 'Pick your usual day',
                    style: theme.textTheme.titleMedium),
                const SizedBox(height: 12),
                _DayOfWeekPicker(
                  value: _dayOfWeek,
                  onChanged: (dow) => setState(() => _dayOfWeek = dow),
                ),

                const SizedBox(height: 20),
                Text(s.chooseTime, style: theme.textTheme.titleMedium),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  children: TimeWindow.values.map((w) {
                    final selected = _window == w;
                    return ChoiceChip(
                      selected: selected,
                      onSelected: (_) => setState(() => _window = w),
                      avatar: Icon(
                        w.icon,
                        size: 17,
                        color: w.isNight ? AppTheme.nightAccent : null,
                      ),
                      label: Text(switch (w) {
                        TimeWindow.morning => s.morning,
                        TimeWindow.afternoon => s.afternoon,
                        TimeWindow.evening => s.evening,
                        TimeWindow.night => s.night,
                      }),
                    );
                  }).toList(),
                ),

                const SizedBox(height: 20),
                _PickerRow<Vehicle>(
                  label: s.chooseVehicle,
                  value: _vehicle?.label,
                  future: repo.vehicles(),
                  itemLabel: (v) => v.label,
                  onSelected: (v) => setState(() => _vehicle = v),
                ),
                const SizedBox(height: 12),
                _PickerRow<SavedLocation>(
                  label: s.chooseLocation,
                  value: _location?.label,
                  future: repo.locations(),
                  itemLabel: (l) => '${l.label} · ${l.parkingSummary}',
                  onSelected: (l) => setState(() => _location = l),
                ),

                if (_error != null) ...[
                  const SizedBox(height: 14),
                  Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
                ],

                const SizedBox(height: 24),
                FilledButton(
                  onPressed: _vehicle != null && _location != null && !_submitting
                      ? _subscribe
                      : null,
                  child: _submitting
                      ? SizedBox(
                          width: 22,
                          height: 22,
                          child: CircularProgressIndicator(strokeWidth: 2.5, color: Theme.of(context).colorScheme.onPrimary),
                        )
                      : Text(s.subscribeNow),
                ),
              ],
            ],
          );
        },
      ),
    );
  }
}

class _PlanCard extends StatelessWidget {
  const _PlanCard({required this.plan, required this.selected, required this.onTap});

  final SubscriptionPlan plan;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);
    final accent = plan.isVip ? AppTheme.nightAccent : theme.colorScheme.primary;

    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(22),
        child: Container(
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            color: selected
                ? accent.withValues(alpha: 0.12)
                : theme.colorScheme.surfaceContainerHighest,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(
              color: selected ? accent : theme.colorScheme.outline.withValues(alpha: 0.6),
              width: selected ? 2 : 1,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(plan.name(s.isArabic), style: theme.textTheme.titleLarge),
                  ),
                  if (plan.isVip)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                      decoration: BoxDecoration(
                        color: accent,
                        borderRadius: BorderRadius.circular(9),
                      ),
                      child: const Text(
                        'VIP',
                        style: TextStyle(
                          color: AppTheme.espresso,
                          fontWeight: FontWeight.w800,
                          fontSize: 11,
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 12),

              Row(
                crossAxisAlignment: CrossAxisAlignment.baseline,
                textBaseline: TextBaseline.alphabetic,
                children: [
                  Text(
                    formatFils(plan.pricePerWashFils, arabic: s.isArabic),
                    style: theme.textTheme.headlineMedium?.copyWith(color: accent),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    s.isArabic ? '/ غسلة' : '/ wash',
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.62),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                '${formatFils(plan.monthlyPriceFils, arabic: s.isArabic)} '
                '${s.isArabic ? "شهرياً" : "per month"}',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.62),
                ),
              ),

              const SizedBox(height: 14),
              ..._benefits(s, plan).map(
                (b) => Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.check_circle_outline, size: 17, color: accent),
                      const SizedBox(width: 8),
                      Expanded(child: Text(b, style: theme.textTheme.bodyMedium)),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  List<String> _benefits(S s, SubscriptionPlan plan) => [
        s.washesPerMonth(plan.washesPerMonth),
        ...plan.includedPackages,
        if (plan.nightIncluded)
          s.isArabic ? 'يشمل الوردية الليلية' : 'Night shift included',
        s.isArabic
            ? '${plan.freeReschedules} تغييرات مجانية شهرياً'
            : '${plan.freeReschedules} free reschedules per month',
        s.isArabic
            ? 'غيّر أو أوقف حتى ٦ ساعات قبل الموعد'
            : 'Change or skip up to 6 hours before',
      ];
}

class _DayOfWeekPicker extends StatelessWidget {
  const _DayOfWeekPicker({required this.value, required this.onChanged});

  final int value;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    // Sunday-first, matching the Jordanian working week.
    final labels = s.isArabic
        ? ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت']
        : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: List.generate(
        7,
        (i) => ChoiceChip(
          selected: value == i,
          onSelected: (_) => onChanged(i),
          label: Text(labels[i]),
        ),
      ),
    );
  }
}

class _PickerRow<T> extends StatelessWidget {
  const _PickerRow({
    required this.label,
    required this.value,
    required this.future,
    required this.itemLabel,
    required this.onSelected,
  });

  final String label;
  final String? value;
  final Future<List<T>> future;
  final String Function(T) itemLabel;
  final ValueChanged<T> onSelected;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: () async {
        final items = await future;
        if (!context.mounted) return;
        await showModalBottomSheet(
          context: context,
          builder: (context) => SafeArea(
            child: ListView(
              shrinkWrap: true,
              children: items
                  .map((item) => ListTile(
                        title: Text(itemLabel(item)),
                        onTap: () {
                          onSelected(item);
                          Navigator.pop(context);
                        },
                      ))
                  .toList(),
            ),
          ),
        );
      },
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: theme.colorScheme.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: theme.colorScheme.outline.withValues(alpha: 0.6)),
        ),
        child: Row(
          children: [
            Expanded(
              child: Text(
                value ?? label,
                style: theme.textTheme.bodyLarge?.copyWith(
                  color: value == null
                      ? theme.colorScheme.onSurface.withValues(alpha: 0.6)
                      : null,
                ),
              ),
            ),
            const Icon(Icons.chevron_right),
          ],
        ),
      ),
    );
  }
}
