import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/theme.dart';
import 'data/cleaner_repository.dart';
import 'features/auth/cleaner_login_screen.dart';
import 'features/shift/shift_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  await SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);

  // Keep the screen awake while a route is in progress. A driver should not
  // have to unlock the phone at every stop with wet hands.
  await SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);

  runApp(const ProviderScope(child: WashyCleanerApp()));
}

class WashyCleanerApp extends ConsumerWidget {
  const WashyCleanerApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return MaterialApp(
      title: 'Washy Washy Cleaner',
      debugShowCheckedModeBanner: false,
      // Dark only — see CleanerTheme for why.
      theme: CleanerTheme.dark,
      home: const _Gate(),
    );
  }
}

/// Decides between login and the shift screen on cold start.
class _Gate extends ConsumerWidget {
  const _Gate();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return FutureBuilder<bool>(
      future: ref.read(cleanerRepositoryProvider).hasSession,
      builder: (context, snapshot) {
        if (!snapshot.hasData) {
          return const Scaffold(body: Center(child: CircularProgressIndicator()));
        }
        return snapshot.data! ? const ShiftScreen() : const CleanerLoginScreen();
      },
    );
  }
}
