import 'package:flutter/material.dart';

import '../../core/l10n/strings.dart';
import '../../core/theme/app_theme.dart';
import '../../data/models.dart';

/// Itemised price breakdown.
///
/// Every line the server computed is shown, including the ones that make the
/// price go up. Hiding a night surcharge behind a single "Total" is how you
/// train customers to distrust the number — showing it next to the discount it
/// partly offsets is how you make the price feel fair.
class QuoteSummary extends StatefulWidget {
  const QuoteSummary({
    super.key,
    required this.quote,
    required this.loading,
    required this.promoCode,
    required this.onPromoChanged,
  });

  final Quote? quote;
  final bool loading;
  final String promoCode;
  final ValueChanged<String> onPromoChanged;

  @override
  State<QuoteSummary> createState() => _QuoteSummaryState();
}

class _QuoteSummaryState extends State<QuoteSummary> {
  late final TextEditingController _promo = TextEditingController(text: widget.promoCode);
  bool _promoOpen = false;

  @override
  void dispose() {
    _promo.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);
    final quote = widget.quote;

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
          if (widget.loading && quote == null)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 32),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (quote == null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Center(
                child: Text(s.somethingWentWrong, style: theme.textTheme.bodyMedium),
              ),
            )
          else ...[
            // Dim while re-quoting rather than swapping in a spinner — the
            // layout stays put and the user sees the old figure until the new
            // one lands, which reads as "updating" not "broken".
            AnimatedOpacity(
              opacity: widget.loading ? 0.45 : 1,
              duration: const Duration(milliseconds: 150),
              child: Column(
                children: [
                  ...quote.lines.where((l) => l.key != 'tax').map(
                        (line) => _Line(
                          label: line.label(s.isArabic),
                          amountFils: line.amountFils,
                          highlight: line.isDiscount,
                          nightAccent: line.key == 'night',
                        ),
                      ),
                  const Divider(height: 24),
                  _Line(label: s.subtotal, amountFils: quote.subtotalFils, muted: true),
                  if (quote.taxFils > 0)
                    _Line(
                      label: quote.lines
                              .where((l) => l.key == 'tax')
                              .map((l) => l.label(s.isArabic))
                              .firstOrNull ??
                          s.tax,
                      amountFils: quote.taxFils,
                      muted: true,
                    ),
                  const Divider(height: 24),
                  Row(
                    children: [
                      Text(s.total, style: theme.textTheme.titleLarge),
                      const Spacer(),
                      Text(
                        formatFils(quote.totalFils, arabic: s.isArabic),
                        style: theme.textTheme.headlineSmall
                            ?.copyWith(color: theme.colorScheme.primary),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],

          const SizedBox(height: 12),

          if (!_promoOpen && widget.promoCode.isEmpty)
            TextButton.icon(
              onPressed: () => setState(() => _promoOpen = true),
              icon: const Icon(Icons.local_offer_outlined, size: 18),
              label: Text(s.promoCode),
              style: TextButton.styleFrom(padding: EdgeInsets.zero),
            )
          else
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _promo,
                    textCapitalization: TextCapitalization.characters,
                    decoration: InputDecoration(
                      hintText: s.promoCode,
                      isDense: true,
                      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                FilledButton.tonal(
                  onPressed: () => widget.onPromoChanged(_promo.text.trim().toUpperCase()),
                  style: FilledButton.styleFrom(minimumSize: const Size(80, 48)),
                  child: Text(s.apply),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

class _Line extends StatelessWidget {
  const _Line({
    required this.label,
    required this.amountFils,
    this.highlight = false,
    this.muted = false,
    this.nightAccent = false,
  });

  final String label;
  final int amountFils;
  final bool highlight;
  final bool muted;
  final bool nightAccent;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    final colour = highlight
        ? AppTheme.success
        : nightAccent
            ? AppTheme.nightAccent
            : muted
                ? theme.colorScheme.onSurface.withValues(alpha: 0.68)
                : null;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        children: [
          if (nightAccent) ...[
            const Icon(Icons.bedtime_outlined, size: 15, color: AppTheme.nightAccent),
            const SizedBox(width: 6),
          ],
          Expanded(
            child: Text(label, style: theme.textTheme.bodyMedium?.copyWith(color: colour)),
          ),
          Text(
            // Discounts read as "−1.500 JD", not "-1.500 JD" — a real minus
            // sign, and RTL-safe because it precedes the numerals either way.
            '${amountFils < 0 ? '−' : ''}${formatFils(amountFils.abs(), arabic: s.isArabic)}',
            style: theme.textTheme.bodyMedium?.copyWith(
              color: colour,
              fontWeight: highlight ? FontWeight.w700 : FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

extension _FirstOrNull<T> on Iterable<T> {
  T? get firstOrNull => isEmpty ? null : first;
}
