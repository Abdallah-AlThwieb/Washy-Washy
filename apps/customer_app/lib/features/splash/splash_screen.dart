import 'package:flutter/material.dart';

import '../../core/l10n/strings.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/washy_mark.dart';

/// Shown while [AuthController] resolves the stored session.
///
/// The router holds every other route here until auth state settles, so this
/// is what prevents a one-frame flash of the sign-in screen for a user who is
/// already logged in.
class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final s = S.of(context);
    final theme = Theme.of(context);

    return Scaffold(
      backgroundColor: AppTheme.surfaceDark,
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const WashyMark(size: 84),
            const SizedBox(height: 24),
            Text(
              s.appName,
              style: theme.textTheme.displaySmall?.copyWith(color: AppTheme.darkText),
            ),
            const SizedBox(height: 8),
            Text(
              s.tagline,
              style: theme.textTheme.bodyMedium?.copyWith(
                color: AppTheme.slate,
              ),
            ),
            const SizedBox(height: 40),
            const SizedBox(
              width: 24,
              height: 24,
              child: CircularProgressIndicator(strokeWidth: 2.5, color: AppTheme.goldLit),
            ),
          ],
        ),
      ),
    );
  }
}
