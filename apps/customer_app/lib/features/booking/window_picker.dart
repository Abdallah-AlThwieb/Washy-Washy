import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../core/l10n/strings.dart';
import '../../core/theme/app_theme.dart';
import '../../data/models.dart';

/// Day + window picker.
///
/// The night window is given visual precedence — its own accent colour, a
/// badge, and a one-line explanation — because it is the reason the product
/// exists. Everything else is a normal option; night is the pitch.
///
/// Unavailable windows stay visible with the reason attached rather than
/// disappearing. "Fully booked" teaches the user something about demand;
/// a missing row just looks broken.
class WindowPicker extends StatelessWidget {
  const WindowPicker({
    super.key,
    required this.days,
    required this.selectedDate,
    required this.selectedWindow,
    required this.onSelect,
  });

  final List<DayAvailability> days;
  final DateTime? selectedDate;
  final TimeWindow? selectedWindow;
  final void Function(DateTime date, TimeWindow window) onSelect;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);

    if (days.isEmpty) {
      return _EmptyState(message: s.isArabic
          ? 'لا تتوفر مواعيد في هذه المنطقة حالياً'
          : 'No slots available in this area right now');
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _DayStrip(
          days: days,
          selectedDate: selectedDate,
          onSelectDay: (date) {
            // Moving to a new day clears the window choice unless the same
            // window is still available there.
            final day = days.firstWhere((d) => _sameDay(d.serviceDate, date));
            final keep = day.windows
                .where((w) => w.available && w.window == selectedWindow)
                .firstOrNull;
            if (keep != null) {
              onSelect(date, keep.window);
            } else {
              final first = day.windows.where((w) => w.available).firstOrNull;
              if (first != null) onSelect(date, first.window);
            }
          },
        ),
        const SizedBox(height: 20),
        ..._windowsForSelectedDay().map(
          (slot) => Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: _WindowTile(
              slot: slot,
              selected: selectedWindow == slot.window &&
                  selectedDate != null &&
                  _sameDay(selectedDate!, _selectedDay().serviceDate),
              onTap: slot.available
                  ? () => onSelect(_selectedDay().serviceDate, slot.window)
                  : null,
            ),
          ),
        ),
      ],
    );
  }

  DayAvailability _selectedDay() {
    if (selectedDate == null) return days.first;
    return days.firstWhere(
      (d) => _sameDay(d.serviceDate, selectedDate!),
      orElse: () => days.first,
    );
  }

  List<WindowSlot> _windowsForSelectedDay() {
    final windows = [..._selectedDay().windows];
    // Night first: it is the headline offer, and burying it under three
    // daytime rows would make it look like an afterthought.
    windows.sort((a, b) {
      if (a.window.isNight != b.window.isNight) return a.window.isNight ? -1 : 1;
      return a.startUtc.compareTo(b.startUtc);
    });
    return windows;
  }

  static bool _sameDay(DateTime a, DateTime b) =>
      a.year == b.year && a.month == b.month && a.day == b.day;
}

// ── Day strip ───────────────────────────────────────────────────────────────

class _DayStrip extends StatelessWidget {
  const _DayStrip({required this.days, required this.selectedDate, required this.onSelectDay});

  final List<DayAvailability> days;
  final DateTime? selectedDate;
  final ValueChanged<DateTime> onSelectDay;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);
    final dayFormat = DateFormat('EEE', s.isArabic ? 'ar' : 'en');
    final dateFormat = DateFormat('d MMM', s.isArabic ? 'ar' : 'en');

    return SizedBox(
      height: 84,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        itemCount: days.length,
        separatorBuilder: (_, __) => const SizedBox(width: 10),
        itemBuilder: (context, index) {
          final day = days[index];
          final selected = selectedDate != null &&
              WindowPicker._sameDay(day.serviceDate, selectedDate!);
          final enabled = day.hasAny;

          return GestureDetector(
            onTap: enabled ? () => onSelectDay(day.serviceDate) : null,
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              width: 76,
              padding: const EdgeInsets.symmetric(vertical: 12),
              decoration: BoxDecoration(
                color: selected
                    ? theme.colorScheme.primary
                    : theme.colorScheme.surfaceContainerHighest,
                borderRadius: BorderRadius.circular(18),
                border: Border.all(
                  color: selected
                      ? theme.colorScheme.primary
                      : theme.colorScheme.outline.withValues(alpha: 0.6),
                ),
              ),
              child: Opacity(
                opacity: enabled ? 1 : 0.35,
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      index == 0
                          ? (s.isArabic ? 'اليوم' : 'Today')
                          : dayFormat.format(day.serviceDate),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: selected ? theme.colorScheme.onPrimary : null,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      dateFormat.format(day.serviceDate),
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: selected ? theme.colorScheme.onPrimary : null,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

// ── Window tile ─────────────────────────────────────────────────────────────

class _WindowTile extends StatelessWidget {
  const _WindowTile({required this.slot, required this.selected, this.onTap});

  final WindowSlot slot;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);
    final isNight = slot.window.isNight;

    final accent = isNight ? AppTheme.nightAccent : theme.colorScheme.primary;
    final disabled = onTap == null;

    final (title, range) = switch (slot.window) {
      TimeWindow.morning => (s.morning, s.morningRange),
      TimeWindow.afternoon => (s.afternoon, s.afternoonRange),
      TimeWindow.evening => (s.evening, s.eveningRange),
      TimeWindow.night => (s.night, s.nightRange),
    };

    return Opacity(
      opacity: disabled ? 0.5 : 1,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(20),
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: selected
                  ? accent.withValues(alpha: 0.14)
                  : theme.colorScheme.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(
                color: selected ? accent : theme.colorScheme.outline.withValues(alpha: 0.6),
                width: selected ? 2 : 1,
              ),
            ),
            child: Row(
              children: [
                Container(
                  width: 46,
                  height: 46,
                  decoration: BoxDecoration(
                    color: accent.withValues(alpha: selected ? 0.22 : 0.12),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Icon(slot.window.icon, color: accent, size: 24),
                ),
                const SizedBox(width: 14),

                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Text(title, style: theme.textTheme.titleMedium),
                          if (isNight) ...[
                            const SizedBox(width: 8),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                              decoration: BoxDecoration(
                                color: accent,
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Text(
                                s.nightBadge,
                                style: theme.textTheme.bodySmall?.copyWith(
                                  color: AppTheme.espresso,
                                  fontWeight: FontWeight.w700,
                                  fontSize: 11,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                      const SizedBox(height: 3),
                      Text(
                        range,
                        style: theme.textTheme.bodyMedium?.copyWith(
                          color: theme.colorScheme.onSurface.withValues(alpha: 0.68),
                        ),
                      ),

                      // The pitch, but only on the night row and only when it
                      // is actually bookable — selling a slot you cannot have
                      // is worse than not selling it.
                      if (isNight && !disabled) ...[
                        const SizedBox(height: 6),
                        Text(
                          s.nightExplainer,
                          style: theme.textTheme.bodySmall?.copyWith(color: accent),
                        ),
                      ],

                      if (disabled) ...[
                        const SizedBox(height: 6),
                        Text(
                          switch (slot.reason) {
                            'FULL' => s.slotFull,
                            'CUTOFF_PASSED' => s.slotClosed,
                            'NIGHT_DISABLED_IN_ZONE' => s.isArabic
                                ? 'الخدمة الليلية غير متاحة في منطقتك بعد'
                                : 'Night service is not in your area yet',
                            _ => s.slotClosed,
                          },
                          style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.error),
                        ),
                      ] else if (slot.isScarce) ...[
                        const SizedBox(height: 6),
                        Text(
                          s.isArabic
                              ? 'بقي ${slot.remainingSlots} مواعيد فقط'
                              : 'Only ${slot.remainingSlots} left',
                          style: theme.textTheme.bodySmall
                              ?.copyWith(color: AppTheme.warning, fontWeight: FontWeight.w600),
                        ),
                      ],
                    ],
                  ),
                ),

                if (selected) Icon(Icons.check_circle, color: accent, size: 26),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _EmptyState extends StatelessWidget {
  const _EmptyState({required this.message});
  final String message;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 48),
        child: Column(
          children: [
            Icon(Icons.event_busy_outlined,
                size: 44, color: Theme.of(context).colorScheme.onSurface.withValues(alpha: 0.4)),
            const SizedBox(height: 12),
            Text(message, textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodyMedium),
          ],
        ),
      );
}

extension _FirstOrNull<T> on Iterable<T> {
  T? get firstOrNull => isEmpty ? null : first;
}
