import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/config/app_config.dart';
import '../../core/l10n/strings.dart';
import '../../core/network/api_exception.dart';
import '../../core/theme/app_theme.dart';
import '../../data/models.dart';
import '../../data/repository.dart';

/// Booking detail.
///
/// Does double duty: it is the checkout screen for an unpaid DRAFT, and the
/// receipt-plus-proof screen once the wash is done. Keeping them together
/// means the deep link in every notification points at one stable route.
class BookingDetailScreen extends ConsumerStatefulWidget {
  const BookingDetailScreen({super.key, required this.bookingId});

  final String bookingId;

  @override
  ConsumerState<BookingDetailScreen> createState() => _BookingDetailScreenState();
}

class _BookingDetailScreenState extends ConsumerState<BookingDetailScreen> {
  Booking? _booking;
  List<Map<String, dynamic>> _proofs = [];
  bool _loading = true;
  bool _paying = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final repo = ref.read(repositoryProvider);
      final booking = await repo.booking(widget.bookingId);
      List<Map<String, dynamic>> proofs = [];
      if (booking.status == BookingStatus.completed) {
        proofs = await repo.proofs(widget.bookingId).catchError((_) => <Map<String, dynamic>>[]);
      }
      if (!mounted) return;
      setState(() {
        _booking = booking;
        _proofs = proofs;
        _loading = false;
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => (_error = e.message, _loading = false).$1);
    }
  }

  Future<void> _pay(String provider) async {
    setState(() {
      _paying = true;
      _error = null;
    });

    try {
      final result = await ref.read(repositoryProvider).checkout(
            provider: provider,
            bookingId: widget.bookingId,
            idempotencyKey: 'pay-${widget.bookingId}',
          );

      // Card payments hand back a 3-D Secure URL. We open it in the system
      // browser rather than an in-app webview: the bank's page needs to be
      // visibly the bank's page, and OTP autofill only works outside a webview.
      if (result.requiresAction && result.redirectUrl != null) {
        final uri = Uri.parse(result.redirectUrl!);
        if (await canLaunchUrl(uri)) {
          await launchUrl(uri, mode: LaunchMode.externalApplication);
        }
        // On return the deep link brings us back; confirm server-side.
        await ref.read(repositoryProvider).confirmPayment(result.paymentId);
      }

      await _load();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _paying = false);
    }
  }

  Future<void> _cancel() async {
    final s = S.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(s.cancel),
        content: Text(s.isArabic
            ? 'قد تُطبق رسوم إلغاء حسب قرب الموعد. سنوضح المبلغ المسترد فوراً.'
            : 'A cancellation fee may apply depending on how close the slot is. '
                "We'll show you the refund straight away."),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: Text(s.back)),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(s.confirm)),
        ],
      ),
    );
    if (confirmed != true) return;

    try {
      final result = await ref.read(repositoryProvider).cancelBooking(widget.bookingId);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(result.refundFils > 0
              ? (s.isArabic
                  ? 'تم الإلغاء. أُعيد ${formatFils(result.refundFils, arabic: true)} إلى محفظتك.'
                  : 'Cancelled. ${formatFils(result.refundFils)} returned to your wallet.')
              : (s.isArabic ? 'تم الإلغاء.' : 'Cancelled.')),
        ),
      );
      await _load();
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    if (_loading) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (_booking == null) {
      return Scaffold(appBar: AppBar(), body: Center(child: Text(_error ?? s.somethingWentWrong)));
    }

    final booking = _booking!;
    final unpaid = booking.status == BookingStatus.draft ||
        booking.status == BookingStatus.pendingPayment;

    return Scaffold(
      appBar: AppBar(
        title: Text(booking.reference),
        actions: [
          if (booking.status.isTrackable)
            IconButton(
              icon: const Icon(Icons.map_outlined),
              onPressed: () => context.push('/track/${booking.trackingToken}'),
            ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          _SummaryCard(booking: booking),
          const SizedBox(height: 20),

          // Proof photos — the reason someone opens this screen the morning
          // after a night wash.
          if (_proofs.isNotEmpty) ...[
            Text(s.beforeAfter, style: theme.textTheme.titleMedium),
            const SizedBox(height: 12),
            SizedBox(
              height: 180,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: _proofs.length,
                separatorBuilder: (_, __) => const SizedBox(width: 10),
                itemBuilder: (_, i) {
                  final proof = _proofs[i];
                  return ClipRRect(
                    borderRadius: BorderRadius.circular(16),
                    child: Stack(
                      children: [
                        CachedNetworkImage(
                          imageUrl: proof['url'] as String? ?? '',
                          width: 240,
                          height: 180,
                          fit: BoxFit.cover,
                          placeholder: (_, __) => Container(
                            width: 240,
                            color: theme.colorScheme.surfaceContainerHighest,
                          ),
                          errorWidget: (_, __, ___) => Container(
                            width: 240,
                            color: theme.colorScheme.surfaceContainerHighest,
                            child: const Icon(Icons.broken_image_outlined),
                          ),
                        ),
                        Positioned(
                          top: 8,
                          left: 8,
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                            decoration: BoxDecoration(
                              color: Colors.black.withValues(alpha: 0.6),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              '${proof['kind']}',
                              style: const TextStyle(color: Colors.white, fontSize: 11),
                            ),
                          ),
                        ),
                      ],
                    ),
                  );
                },
              ),
            ),
            const SizedBox(height: 20),
          ],

          if (_error != null) ...[
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: theme.colorScheme.error.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(14),
              ),
              child: Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
            ),
            const SizedBox(height: 16),
          ],

          if (unpaid) _PaymentPicker(paying: _paying, onPay: _pay),

          if (booking.status.isCancellable && !unpaid) ...[
            const SizedBox(height: 12),
            OutlinedButton(
              onPressed: _cancel,
              style: OutlinedButton.styleFrom(foregroundColor: theme.colorScheme.error),
              child: Text(s.cancel),
            ),
          ],

          if (booking.canReview) ...[
            const SizedBox(height: 12),
            FilledButton.tonal(
              onPressed: () => _showReviewSheet(booking.id),
              child: Text(s.isArabic ? 'قيّم الخدمة' : 'Rate this wash'),
            ),
          ],

          const SizedBox(height: 20),
          TextButton.icon(
            onPressed: () => launchUrl(
              Uri.parse('https://wa.me/${AppConfig.supportWhatsApp.replaceAll('+', '')}'),
              mode: LaunchMode.externalApplication,
            ),
            icon: const Icon(Icons.support_agent_outlined, size: 18),
            label: Text(s.contactSupport),
          ),
        ],
      ),
    );
  }

  Future<void> _showReviewSheet(String bookingId) async {
    var rating = 5;
    final s = S.of(context);

    await showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      builder: (context) => StatefulBuilder(
        builder: (context, setSheetState) => Padding(
          padding: EdgeInsets.only(
            left: 20,
            right: 20,
            top: 20,
            bottom: MediaQuery.of(context).viewInsets.bottom + 20,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(s.isArabic ? 'كيف كانت الغسلة؟' : 'How was the wash?',
                  style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 18),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: List.generate(
                  5,
                  (i) => IconButton(
                    iconSize: 36,
                    onPressed: () => setSheetState(() => rating = i + 1),
                    icon: Icon(
                      i < rating ? Icons.star_rounded : Icons.star_outline_rounded,
                      color: AppTheme.warning,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 18),
              FilledButton(
                onPressed: () async {
                  await ref
                      .read(repositoryProvider)
                      .review(bookingId, rating: rating)
                      .catchError((_) {});
                  if (context.mounted) Navigator.pop(context);
                  await _load();
                },
                child: Text(s.confirm),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard({required this.booking});
  final Booking booking;

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);
    final isNight = booking.window.isNight;

    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: theme.colorScheme.outline.withValues(alpha: 0.6)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(booking.window.icon,
                  color: isNight ? AppTheme.nightAccent : theme.colorScheme.primary),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  DateFormat('EEEE d MMM', s.isArabic ? 'ar' : 'en')
                      .format(booking.scheduledStart.toLocal()),
                  style: theme.textTheme.titleMedium,
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          _Row(label: s.chooseVehicle, value: booking.carLabel),
          if (booking.packageName != null)
            _Row(label: s.choosePackage, value: booking.packageName!),
          if (booking.parkingSummary != null && booking.parkingSummary!.isNotEmpty)
            _Row(label: s.parkingSpot, value: booking.parkingSummary!),
          const Divider(height: 24),
          Row(
            children: [
              Text(s.total, style: theme.textTheme.titleMedium),
              const Spacer(),
              Text(
                formatFils(booking.totalFils, arabic: s.isArabic),
                style: theme.textTheme.titleLarge?.copyWith(color: theme.colorScheme.primary),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 110,
            child: Text(
              label,
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurface.withValues(alpha: 0.62),
              ),
            ),
          ),
          Expanded(child: Text(value, style: theme.textTheme.bodyMedium)),
        ],
      ),
    );
  }
}

class _PaymentPicker extends ConsumerWidget {
  const _PaymentPicker({required this.paying, required this.onPay});

  final bool paying;
  final ValueChanged<String> onPay;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = S.of(context);

    return FutureBuilder<List<Map<String, dynamic>>>(
      future: ref.read(repositoryProvider).paymentMethods(),
      builder: (context, snapshot) {
        final methods = snapshot.data ?? const [];
        if (methods.isEmpty) return const SizedBox.shrink();

        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(s.paymentMethod, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 12),
            ...methods.map(
              (m) => Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: OutlinedButton.icon(
                  onPressed: paying ? null : () => onPay(m['provider'] as String),
                  icon: Icon(switch (m['provider']) {
                    'HYPERPAY' => Icons.credit_card,
                    'WALLET' => Icons.account_balance_wallet_outlined,
                    'CASH' => Icons.payments_outlined,
                    _ => Icons.phone_android_outlined,
                  }),
                  label: Text(m[s.isArabic ? 'labelAr' : 'labelEn'] as String? ?? ''),
                  style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(54)),
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}
