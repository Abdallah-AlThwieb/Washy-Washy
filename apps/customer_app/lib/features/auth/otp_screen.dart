import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/l10n/strings.dart';
import '../../core/network/api_exception.dart';
import 'auth_controller.dart';

class OtpScreen extends ConsumerStatefulWidget {
  const OtpScreen({
    super.key,
    required this.challengeId,
    required this.phone,
    this.devCode,
  });

  final String challengeId;
  final String phone;

  /// Populated only when the API runs with OTP_DEV_BYPASS_CODE set, so local
  /// development never needs a real SMS gateway.
  final String? devCode;

  @override
  ConsumerState<OtpScreen> createState() => _OtpScreenState();
}

class _OtpScreenState extends ConsumerState<OtpScreen> {
  final _controller = TextEditingController();
  final _focus = FocusNode();

  late String _challengeId;
  bool _busy = false;
  String? _error;
  int _resendIn = 60;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _challengeId = widget.challengeId;

    // Prefill in development so the flow is one tap instead of copying a code
    // out of the server log.
    if (widget.devCode != null) _controller.text = widget.devCode!;

    _startResendTimer();
    WidgetsBinding.instance.addPostFrameCallback((_) => _focus.requestFocus());
  }

  @override
  void dispose() {
    _timer?.cancel();
    _controller.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _startResendTimer() {
    _timer?.cancel();
    setState(() => _resendIn = 60);
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) return timer.cancel();
      setState(() => _resendIn--);
      if (_resendIn <= 0) timer.cancel();
    });
  }

  Future<void> _verify() async {
    if (_controller.text.length < 4 || _busy) return;

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      await ref.read(authControllerProvider.notifier).verifyOtp(
            challengeId: _challengeId,
            code: _controller.text,
          );
      // The router redirect takes over from here once auth state flips.
      if (mounted) context.go('/home');
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.message;
        // Wrong code: clear the field so the next attempt starts clean rather
        // than making the user select-all and retype.
        if (e.code == 'OTP_INVALID') _controller.clear();
      });
    } catch (_) {
      if (mounted) setState(() => _error = S.of(context).somethingWentWrong);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _resend() async {
    if (_resendIn > 0) return;
    setState(() => _error = null);
    try {
      final result = await ref.read(authControllerProvider.notifier).requestOtp(widget.phone);
      // A resend creates a NEW challenge; the old one is consumed server-side,
      // so we must swap the id or the next verify would target a dead code.
      setState(() {
        _challengeId = result.challengeId;
        if (result.devCode != null) _controller.text = result.devCode!;
      });
      _startResendTimer();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      appBar: AppBar(leading: BackButton(onPressed: () => context.pop())),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(s.enterCode, style: theme.textTheme.headlineMedium),
              const SizedBox(height: 8),
              Text(
                s.codeSentTo(widget.phone),
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.7),
                ),
              ),
              const SizedBox(height: 32),

              TextField(
                controller: _controller,
                focusNode: _focus,
                keyboardType: TextInputType.number,
                // Lets iOS and Android offer the SMS code from the notification.
                autofillHints: const [AutofillHints.oneTimeCode],
                textAlign: TextAlign.center,
                maxLength: 6,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                style: theme.textTheme.displaySmall?.copyWith(letterSpacing: 14),
                decoration: InputDecoration(
                  counterText: '',
                  hintText: '••••••',
                  errorText: _error,
                ),
                onChanged: (value) {
                  setState(() => _error = null);
                  // Submit automatically on the last digit — nobody wants to
                  // reach for a button after typing a 6-digit code.
                  if (value.length == 6) _verify();
                },
              ),

              const SizedBox(height: 20),
              FilledButton(
                onPressed: _controller.text.length >= 4 && !_busy ? _verify : null,
                child: _busy
                    ? SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(strokeWidth: 2.5, color: Theme.of(context).colorScheme.onPrimary),
                      )
                    : Text(s.verify),
              ),

              const SizedBox(height: 16),
              Center(
                child: TextButton(
                  onPressed: _resendIn > 0 ? null : _resend,
                  child: Text(_resendIn > 0 ? s.resendIn(_resendIn) : s.resendCode),
                ),
              ),

              if (widget.devCode != null) ...[
                const Spacer(),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: theme.colorScheme.tertiary.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Text(
                    'Development build — OTP bypass is active. '
                    'This banner never appears in a production build.',
                    style: theme.textTheme.bodySmall,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
