import 'package:flutter/material.dart';

import '../../core/l10n/strings.dart';

/// "Is water or power available on site?"
///
/// This is an operational question dressed as a customer benefit, and the
/// framing matters. The honest reason we ask is that a 400-litre tank is the
/// binding constraint on how many cars a van can do in one night — a customer
/// with a tap lets us route a lighter vehicle and fit more stops.
///
/// So the copy leads with the discount, not with our logistics. Answering
/// "neither" is a first-class option with no guilt attached, because a wrong
/// "yes" is far more expensive than a "no": the van arrives unequipped.
class UtilityQuestion extends StatelessWidget {
  const UtilityQuestion({
    super.key,
    required this.hasWater,
    required this.hasPower,
    required this.onChanged,
  });

  final bool? hasWater;
  final bool? hasPower;
  final void Function(bool? water, bool? power) onChanged;

  bool get _neitherSelected => hasWater == false && hasPower == false;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: theme.colorScheme.outline.withValues(alpha: 0.6)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(s.utilityQuestion, style: theme.textTheme.titleMedium),
          const SizedBox(height: 4),
          Text(
            s.utilityWhy,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurface.withValues(alpha: 0.68),
            ),
          ),
          const SizedBox(height: 14),

          _Toggle(
            label: s.waterAvailable,
            icon: Icons.water_drop_outlined,
            value: hasWater ?? false,
            onChanged: (value) => onChanged(value, hasPower),
          ),
          const SizedBox(height: 8),
          _Toggle(
            label: s.powerAvailable,
            icon: Icons.power_outlined,
            value: hasPower ?? false,
            onChanged: (value) => onChanged(hasWater, value),
          ),

          const SizedBox(height: 12),
          // An explicit "no" is meaningfully different from an unanswered
          // question: it tells dispatch to send a fully self-contained van.
          InkWell(
            onTap: () => onChanged(false, false),
            borderRadius: BorderRadius.circular(12),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 4),
              child: Row(
                children: [
                  Icon(
                    _neitherSelected
                        ? Icons.radio_button_checked
                        : Icons.radio_button_unchecked,
                    size: 20,
                    color: _neitherSelected
                        ? theme.colorScheme.primary
                        : theme.colorScheme.onSurface.withValues(alpha: 0.5),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(s.neitherAvailable, style: theme.textTheme.bodyMedium),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _Toggle extends StatelessWidget {
  const _Toggle({
    required this.label,
    required this.icon,
    required this.value,
    required this.onChanged,
  });

  final String label;
  final IconData icon;
  final bool value;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return InkWell(
      onTap: () => onChanged(!value),
      borderRadius: BorderRadius.circular(12),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 4),
        child: Row(
          children: [
            Icon(icon, size: 20, color: theme.colorScheme.primary),
            const SizedBox(width: 10),
            Expanded(child: Text(label, style: theme.textTheme.bodyMedium)),
            Switch.adaptive(value: value, onChanged: onChanged),
          ],
        ),
      ),
    );
  }
}
