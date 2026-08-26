import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/l10n/strings.dart';
import '../../core/network/api_exception.dart';
import '../../core/theme/app_theme.dart';
import 'auth_controller.dart';

/// Phone entry.
///
/// Deliberately the whole first screen: no email, no password, no "create
/// account vs sign in" fork. The server treats an unknown number as a signup
/// and a known one as a login, so the user never has to know which they are.
class PhoneScreen extends ConsumerStatefulWidget {
  const PhoneScreen({super.key});

  @override
  ConsumerState<PhoneScreen> createState() => _PhoneScreenState();
}

class _PhoneScreenState extends ConsumerState<PhoneScreen> {
  final _controller = TextEditingController();
  final _focus = FocusNode();
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    // Autofocus after the first frame so the keyboard animation does not fight
    // the route transition.
    WidgetsBinding.instance.addPostFrameCallback((_) => _focus.requestFocus());
  }

  @override
  void dispose() {
    _controller.dispose();
    _focus.dispose();
    super.dispose();
  }

  bool get _isValid {
    final digits = _controller.text.replaceAll(RegExp(r'\D'), '');
    // Accepts 07XXXXXXXX or 7XXXXXXXX; the server normalises to E.164.
    return RegExp(r'^0?7[789]\d{7}$').hasMatch(digits);
  }

  Future<void> _submit() async {
    if (!_isValid || _busy) return;

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      final result = await ref.read(authControllerProvider.notifier).requestOtp(_controller.text);
      if (!mounted) return;

      context.push('/auth/otp', extra: {
        'challengeId': result.challengeId,
        'phone': _controller.text,
        'devCode': result.devCode,
      });
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) setState(() => _error = S.of(context).somethingWentWrong);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 24, 24, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Spacer(flex: 2),

              // Brand mark. A gleam over a night-blue field.
              Container(
                width: 72,
                height: 72,
                decoration: BoxDecoration(
                  gradient: const LinearGradient(
                    colors: [AppTheme.brandPrimary, AppTheme.nightAccent],
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                  ),
                  borderRadius: BorderRadius.circular(22),
                ),
                child: const Icon(Icons.auto_awesome, color: Colors.white, size: 36),
              ),
              const SizedBox(height: 28),

              Text(s.appName, style: theme.textTheme.displaySmall),
              const SizedBox(height: 8),
              Text(
                s.nightPitch,
                style: theme.textTheme.bodyLarge?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.72),
                ),
              ),

              const SizedBox(height: 40),
              Text(s.enterPhone, style: theme.textTheme.titleMedium),
              const SizedBox(height: 12),

              TextField(
                controller: _controller,
                focusNode: _focus,
                keyboardType: TextInputType.phone,
                autofillHints: const [AutofillHints.telephoneNumberNational],
                textInputAction: TextInputAction.done,
                onChanged: (_) => setState(() => _error = null),
                onSubmitted: (_) => _submit(),
                inputFormatters: [
                  FilteringTextInputFormatter.digitsOnly,
                  LengthLimitingTextInputFormatter(10),
                ],
                style: theme.textTheme.headlineSmall?.copyWith(letterSpacing: 1.5),
                decoration: InputDecoration(
                  hintText: s.phoneHint,
                  errorText: _error,
                  // The country code is fixed: Washy Washy operates in Jordan only,
                  // so a country picker would be three taps of pure friction.
                  prefixIcon: Padding(
                    padding: const EdgeInsetsDirectional.only(start: 18, end: 8),
                    child: Text(
                      '🇯🇴  +962',
                      style: theme.textTheme.titleMedium?.copyWith(
                        color: theme.colorScheme.onSurface.withValues(alpha: 0.7),
                      ),
                    ),
                  ),
                  prefixIconConstraints: const BoxConstraints(minWidth: 0, minHeight: 0),
                ),
              ),

              const SizedBox(height: 20),
              FilledButton(
                onPressed: _isValid && !_busy ? _submit : null,
                child: _busy
                    ? const SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white),
                      )
                    : Text(s.sendCode),
              ),

              const Spacer(flex: 3),

              Text(
                s.isArabic
                    ? 'بالمتابعة أنت توافق على الشروط وسياسة الخصوصية'
                    : 'By continuing you agree to our Terms and Privacy Policy',
                textAlign: TextAlign.center,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.5),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
