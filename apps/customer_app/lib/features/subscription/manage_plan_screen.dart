import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../core/l10n/strings.dart';
import '../../core/network/api_exception.dart';
import '../../core/theme/app_theme.dart';
import '../../data/models.dart';
import '../../data/repository.dart';

/// Manage a monthly plan.
///
/// The centrepiece is the slot list, where each upcoming wash carries a live
/// countdown to its 6-hour freeze. That countdown is the product's flexibility
/// promise made visible: the customer can see exactly how long they have left
/// to move a wash, rather than discovering the rule only when it refuses them.
///
/// The server is still the authority — a reschedule inside the window is
/// rejected with SLOT_FROZEN regardless of what the client shows — but a
/// visible countdown means that rejection almost never happens.
class ManagePlanScreen extends ConsumerStatefulWidget {
  const ManagePlanScreen({super.key, required this.subscriptionId});

  final String subscriptionId;

  @override
  ConsumerState<ManagePlanScreen> createState() => _ManagePlanScreenState();
}

class _ManagePlanScreenState extends ConsumerState<ManagePlanScreen> {
  List<SubscriptionSlot> _slots = [];
  Map<String, dynamic>? _subscription;
  bool _loading = true;
  String? _error;
  Timer? _ticker;

  @override
  void initState() {
    super.initState();
    _load();
    // Recompute the countdown every 30s. Cheap, and it means a slot visibly
    // locks while the screen is open instead of going stale.
    _ticker = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _ticker?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final repo = ref.read(repositoryProvider);
      final results = await Future.wait([
        repo.slots(widget.subscriptionId),
        repo.mySubscriptions(),
      ]);
      if (!mounted) return;
      setState(() {
        _slots = results[0] as List<SubscriptionSlot>;
        _subscription = (results[1] as List<Map<String, dynamic>>)
            .where((s) => s['id'] == widget.subscriptionId)
            .firstOrNull;
        _loading = false;
        _error = null;
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => (_error = e.message, _loading = false).$1);
    }
  }

  /// Client-side countdown derived from the slot time, not from the value the
  /// server sent — otherwise the number freezes at whatever it was on load.
  int _minutesUntilFreeze(SubscriptionSlot slot) {
    const freezeHours = 6;
    final freezeAt = slot.scheduledFor.subtract(const Duration(hours: freezeHours));
    final minutes = freezeAt.difference(DateTime.now().toUtc()).inMinutes;
    return minutes < 0 ? 0 : minutes;
  }

  bool _isFrozen(SubscriptionSlot slot) => _minutesUntilFreeze(slot) <= 0;

  Future<void> _skip(SubscriptionSlot slot) async {
    final s = S.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(s.skipThisWeek),
        content: Text(s.isArabic
            ? 'سنتخطى هذه الغسلة فقط. باقي الجدول لا يتغير.'
            : "We'll skip just this wash. The rest of your schedule is unchanged."),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: Text(s.cancel)),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(s.confirm)),
        ],
      ),
    );
    if (confirmed != true) return;

    try {
      await ref.read(repositoryProvider).skipSlot(slot.id);
      await _load();
    } on ApiException catch (e) {
      if (mounted) _showError(e.message);
    }
  }

  Future<void> _reschedule(SubscriptionSlot slot) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: slot.scheduledFor.toLocal().add(const Duration(days: 1)),
      firstDate: DateTime.now().add(const Duration(hours: 7)),
      lastDate: DateTime.now().add(const Duration(days: 30)),
    );
    if (picked == null) return;

    try {
      await ref.read(repositoryProvider).rescheduleSlot(slot.id, serviceDate: picked);
      await _load();
    } on ApiException catch (e) {
      if (!mounted) return;
      // The server refused. Its message already explains why (frozen, outside
      // the cycle, out of free changes) so show that verbatim.
      _showError(e.message);
      if (e.code == 'SLOT_FROZEN') _load();
    }
  }

  void _showError(String message) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(message), backgroundColor: Theme.of(context).colorScheme.error),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    final plan = _subscription?['plan'] as Map<String, dynamic>?;
    final status = _subscription?['status'] as String? ?? 'ACTIVE';
    final freeReschedules = plan?['freeReschedules'] as int? ?? 0;
    final used = _subscription?['reschedulesUsedThisCycle'] as int? ?? 0;

    return Scaffold(
      appBar: AppBar(title: Text(s.manageePlan)),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!))
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(
                    padding: const EdgeInsets.all(20),
                    children: [
                      _PlanHeader(
                        planName: (plan?[s.isArabic ? 'nameAr' : 'nameEn'] as String?) ?? '',
                        status: status,
                        washesUsed: _subscription?['washesUsedThisCycle'] as int? ?? 0,
                        washesTotal: plan?['washesPerMonth'] as int? ?? 4,
                        renewsOn: _subscription?['currentPeriodEnd'] as String?,
                      ),
                      const SizedBox(height: 20),

                      Row(
                        children: [
                          Text(s.isArabic ? 'المواعيد القادمة' : 'Upcoming washes',
                              style: theme.textTheme.titleMedium),
                          const Spacer(),
                          Text(
                            '${(freeReschedules - used).clamp(0, freeReschedules)} ${s.freeChangesLeft}',
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: theme.colorScheme.onSurface.withValues(alpha: 0.68),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),

                      ..._slots
                          .where((slot) => slot.scheduledFor.isAfter(
                              DateTime.now().toUtc().subtract(const Duration(hours: 12))))
                          .map(
                            (slot) => Padding(
                              padding: const EdgeInsets.only(bottom: 12),
                              child: _SlotCard(
                                slot: slot,
                                frozen: _isFrozen(slot),
                                minutesUntilFreeze: _minutesUntilFreeze(slot),
                                onReschedule: () => _reschedule(slot),
                                onSkip: () => _skip(slot),
                              ),
                            ),
                          ),

                      const SizedBox(height: 24),
                      _PlanActions(
                        status: status,
                        onPause: () async {
                          try {
                            await ref
                                .read(repositoryProvider)
                                .pausePlan(widget.subscriptionId);
                            await _load();
                          } on ApiException catch (e) {
                            if (mounted) _showError(e.message);
                          }
                        },
                        onResume: () async {
                          await ref.read(repositoryProvider).resumePlan(widget.subscriptionId);
                          await _load();
                        },
                        onCancel: () => _confirmCancel(),
                      ),
                    ],
                  ),
                ),
    );
  }

  Future<void> _confirmCancel() async {
    final s = S.of(context);

    // Cancel-at-period-end is the default and is presented first: the customer
    // has already paid for this month's washes, and quietly voiding them would
    // be the fastest route to a chargeback.
    final choice = await showModalBottomSheet<String>(
      context: context,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Padding(
              padding: const EdgeInsets.all(20),
              child: Text(s.cancelPlan, style: Theme.of(context).textTheme.titleLarge),
            ),
            ListTile(
              leading: const Icon(Icons.event_available_outlined),
              title: Text(s.isArabic ? 'إلغاء في نهاية الفترة' : 'Cancel at period end'),
              subtitle: Text(s.isArabic
                  ? 'تحتفظ بالغسلات المدفوعة حتى نهاية الشهر'
                  : 'Keep the washes you have paid for until the month ends'),
              onTap: () => Navigator.pop(context, 'period_end'),
            ),
            ListTile(
              leading: Icon(Icons.cancel_outlined, color: Theme.of(context).colorScheme.error),
              title: Text(s.isArabic ? 'إلغاء فوري' : 'Cancel immediately'),
              subtitle: Text(s.isArabic
                  ? 'تفقد الغسلات المتبقية دون استرداد'
                  : 'You lose the remaining washes with no refund'),
              onTap: () => Navigator.pop(context, 'immediate'),
            ),
            const SizedBox(height: 12),
          ],
        ),
      ),
    );

    if (choice == null) return;

    try {
      await ref.read(repositoryProvider).cancelPlan(
            widget.subscriptionId,
            immediate: choice == 'immediate',
          );
      await _load();
    } on ApiException catch (e) {
      if (mounted) _showError(e.message);
    }
  }
}

// ── Slot card ───────────────────────────────────────────────────────────────

class _SlotCard extends StatelessWidget {
  const _SlotCard({
    required this.slot,
    required this.frozen,
    required this.minutesUntilFreeze,
    required this.onReschedule,
    required this.onSkip,
  });

  final SubscriptionSlot slot;
  final bool frozen;
  final int minutesUntilFreeze;
  final VoidCallback onReschedule;
  final VoidCallback onSkip;

  String _countdown() {
    final h = minutesUntilFreeze ~/ 60;
    final m = minutesUntilFreeze % 60;
    return h > 0 ? '${h}h ${m}m' : '${m}m';
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);
    final local = slot.scheduledFor.toLocal();
    final isNight = slot.window.isNight;
    final accent = isNight ? AppTheme.nightAccent : theme.colorScheme.primary;

    final consumed = slot.status == 'CONSUMED';
    final skipped = slot.status == 'SKIPPED';

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(
          color: frozen && !consumed && !skipped
              ? AppTheme.warning.withValues(alpha: 0.5)
              : theme.colorScheme.outline.withValues(alpha: 0.6),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: accent.withValues(alpha: 0.14),
                  borderRadius: BorderRadius.circular(13),
                ),
                child: Icon(slot.window.icon, color: accent, size: 22),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      DateFormat('EEEE d MMM', s.isArabic ? 'ar' : 'en').format(local),
                      style: theme.textTheme.titleMedium?.copyWith(
                        decoration: skipped ? TextDecoration.lineThrough : null,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      isNight ? s.nightRange : DateFormat('h:mm a').format(local),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurface.withValues(alpha: 0.68),
                      ),
                    ),
                  ],
                ),
              ),
              if (consumed)
                const Icon(Icons.check_circle, color: AppTheme.success, size: 22)
              else if (skipped)
                Text(s.isArabic ? 'متخطى' : 'Skipped', style: theme.textTheme.bodySmall),
            ],
          ),

          if (!consumed && !skipped) ...[
            const SizedBox(height: 14),

            // The flexibility promise, or the reason it has expired.
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: (frozen ? AppTheme.warning : AppTheme.success).withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    frozen ? Icons.lock_outline : Icons.schedule,
                    size: 16,
                    color: frozen ? AppTheme.warning : AppTheme.success,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      frozen ? s.slotLockedWhy : s.changeableFor(_countdown()),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: frozen ? AppTheme.warning : AppTheme.success,
                      ),
                    ),
                  ),
                ],
              ),
            ),

            if (!frozen) ...[
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: onReschedule,
                      icon: const Icon(Icons.edit_calendar_outlined, size: 18),
                      label: Text(s.reschedule),
                      style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: onSkip,
                      icon: const Icon(Icons.skip_next_outlined, size: 18),
                      label: Text(s.skipThisWeek),
                      style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)),
                    ),
                  ),
                ],
              ),
            ],
          ],
        ],
      ),
    );
  }
}

// ── Header & actions ────────────────────────────────────────────────────────

class _PlanHeader extends StatelessWidget {
  const _PlanHeader({
    required this.planName,
    required this.status,
    required this.washesUsed,
    required this.washesTotal,
    required this.renewsOn,
  });

  final String planName;
  final String status;
  final int washesUsed;
  final int washesTotal;
  final String? renewsOn;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);
    final remaining = (washesTotal - washesUsed).clamp(0, washesTotal);

    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [
            theme.colorScheme.primary.withValues(alpha: 0.22),
            AppTheme.nightAccent.withValues(alpha: 0.18),
          ],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(24),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text(planName, style: theme.textTheme.titleLarge)),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: status == 'ACTIVE'
                      ? AppTheme.success.withValues(alpha: 0.2)
                      : AppTheme.warning.withValues(alpha: 0.2),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(
                  status,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: status == 'ACTIVE' ? AppTheme.success : AppTheme.warning,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          Text(
            s.isArabic
                ? 'بقي $remaining من $washesTotal غسلات هذا الشهر'
                : '$remaining of $washesTotal washes left this month',
            style: theme.textTheme.bodyMedium,
          ),
          const SizedBox(height: 10),
          ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: LinearProgressIndicator(
              value: washesTotal == 0 ? 0 : washesUsed / washesTotal,
              minHeight: 8,
              backgroundColor: Colors.white.withValues(alpha: 0.18),
            ),
          ),
          if (renewsOn != null) ...[
            const SizedBox(height: 12),
            Text(
              s.isArabic
                  ? 'يتجدد في ${DateFormat('d MMM').format(DateTime.parse(renewsOn!))}'
                  : 'Renews on ${DateFormat('d MMM').format(DateTime.parse(renewsOn!))}',
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.68),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _PlanActions extends StatelessWidget {
  const _PlanActions({
    required this.status,
    required this.onPause,
    required this.onResume,
    required this.onCancel,
  });

  final String status;
  final VoidCallback onPause;
  final VoidCallback onResume;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);

    return Column(
      children: [
        if (status == 'PAUSED')
          OutlinedButton.icon(
            onPressed: onResume,
            icon: const Icon(Icons.play_arrow_outlined),
            label: Text(s.resumePlan),
          )
        else
          OutlinedButton.icon(
            onPressed: onPause,
            icon: const Icon(Icons.pause_outlined),
            label: Text(s.pausePlan),
          ),
        const SizedBox(height: 10),
        TextButton(
          onPressed: onCancel,
          style: TextButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
          child: Text(s.cancelPlan),
        ),
      ],
    );
  }
}

extension _FirstOrNull<T> on Iterable<T> {
  T? get firstOrNull => isEmpty ? null : first;
}
