import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../data/cleaner_repository.dart';
import '../shift/shift_screen.dart';

/// Cleaner sign-in.
///
/// Same phone + OTP flow as the customer app, but the account must already
/// exist with the CLEANER role — a technician is onboarded by ops, never by
/// self-signup. The server enforces that; this screen just reports it.
class CleanerLoginScreen extends ConsumerStatefulWidget {
  const CleanerLoginScreen({super.key});

  @override
  ConsumerState<CleanerLoginScreen> createState() => _CleanerLoginScreenState();
}

class _CleanerLoginScreenState extends ConsumerState<CleanerLoginScreen> {
  final _phone = TextEditingController();
  final _code = TextEditingController();

  String? _challengeId;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _phone.dispose();
    _code.dispose();
    super.dispose();
  }

  String _message(Object error) {
    final response = (error as dynamic)?.response?.data;
    if (response is Map && response['error'] is Map) {
      return response['error']['message']?.toString() ?? 'Something went wrong';
    }
    return 'Could not reach the server. Check your connection.';
  }

  Future<void> _sendCode() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final id = await ref.read(cleanerRepositoryProvider).requestOtp(_phone.text);
      setState(() => _challengeId = id);
    } catch (e) {
      setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _verify() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final user = await ref
          .read(cleanerRepositoryProvider)
          .verifyOtp(_challengeId!, _code.text);

      // A customer account signing into the cleaner app would land on a screen
      // with no jobs and no explanation, so refuse it clearly instead.
      if (user['role'] != 'CLEANER') {
        await ref.read(cleanerRepositoryProvider).signOut();
        setState(() => _error =
            'This number is not registered as a Washy Washy cleaner. Contact your supervisor.');
        return;
      }

      if (mounted) {
        Navigator.of(context).pushReplacement(
          MaterialPageRoute(builder: (_) => const ShiftScreen()),
        );
      }
    } catch (e) {
      setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final atCodeStep = _challengeId != null;

    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Spacer(),
              Container(
                width: 64,
                height: 64,
                decoration: BoxDecoration(
                  color: CleanerTheme.accent,
                  borderRadius: BorderRadius.circular(CleanerTheme.radius),
                ),
                child: const Icon(Icons.local_shipping_outlined, color: Colors.white, size: 32),
              ),
              const SizedBox(height: 24),
              Text('Washy Washy Cleaner', style: theme.textTheme.headlineMedium),
              const SizedBox(height: 6),
              Text(
                'Sign in with the number your supervisor registered.',
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.7),
                ),
              ),
              const SizedBox(height: 32),

              if (!atCodeStep)
                TextField(
                  controller: _phone,
                  keyboardType: TextInputType.phone,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  decoration: const InputDecoration(
                    prefixText: '+962  ',
                    hintText: '79 123 4567',
                  ),
                )
              else
                TextField(
                  controller: _code,
                  keyboardType: TextInputType.number,
                  textAlign: TextAlign.center,
                  maxLength: 6,
                  style: theme.textTheme.headlineMedium?.copyWith(letterSpacing: 10),
                  decoration: const InputDecoration(counterText: '', hintText: '••••••'),
                  onChanged: (v) {
                    if (v.length == 6) _verify();
                  },
                ),

              if (_error != null) ...[
                const SizedBox(height: 14),
                Text(_error!, style: const TextStyle(color: CleanerTheme.danger)),
              ],

              const SizedBox(height: 20),
              FilledButton(
                onPressed: _busy ? null : (atCodeStep ? _verify : _sendCode),
                child: _busy
                    ? SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(strokeWidth: 2.5, color: Theme.of(context).colorScheme.onPrimary),
                      )
                    : Text(atCodeStep ? 'Sign in' : 'Send code'),
              ),

              if (atCodeStep)
                TextButton(
                  onPressed: () => setState(() {
                    _challengeId = null;
                    _code.clear();
                  }),
                  child: const Text('Use a different number'),
                ),

              const Spacer(flex: 2),
            ],
          ),
        ),
      ),
    );
  }
}
