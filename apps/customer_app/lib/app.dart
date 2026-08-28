import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'core/config/app_config.dart';
import 'core/theme/app_theme.dart';
import 'features/auth/auth_controller.dart';
import 'features/auth/phone_screen.dart';
import 'features/auth/otp_screen.dart';
import 'features/booking/booking_flow_screen.dart';
import 'features/booking/booking_detail_screen.dart';
import 'features/home/home_shell.dart';
import 'features/splash/splash_screen.dart';
import 'features/subscription/plans_screen.dart';
import 'features/subscription/manage_plan_screen.dart';
import 'features/tracking/tracking_screen.dart';
import 'features/vehicles/add_vehicle_screen.dart';
import 'features/locations/pin_location_screen.dart';

/// App locale, kept in a provider so switching language rebuilds the tree and
/// flips text direction in one go.
final localeProvider = StateProvider<Locale>((_) => Locale(AppConfig.locale));

/// Theme mode. Follows the device.
///
/// The brand *is* the light one — a matte limestone tile — so forcing dark
/// would mean most customers never see it. But a booking is often made in bed
/// at 1 AM, and anyone who cares about that has already set their phone to
/// dark, which the espresso theme then answers. Letting the device decide
/// serves both without guessing; the provider stays writable so a preference
/// toggle can override it.
final themeModeProvider = StateProvider<ThemeMode>((_) => ThemeMode.system);

class WashyApp extends ConsumerWidget {
  const WashyApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final locale = ref.watch(localeProvider);
    final themeMode = ref.watch(themeModeProvider);
    final router = ref.watch(routerProvider);

    return MaterialApp.router(
      title: 'Washy Washy',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light,
      darkTheme: AppTheme.dark,
      themeMode: themeMode,
      routerConfig: router,
      locale: locale,
      supportedLocales: const [Locale('ar'), Locale('en')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      builder: (context, child) {
        // Cap text scaling: Washy Washy's layouts stay usable up to 1.3x, beyond
        // which the booking summary starts clipping on small devices.
        final scale = MediaQuery.textScalerOf(context).clamp(
          minScaleFactor: 0.9,
          maxScaleFactor: 1.3,
        );
        return MediaQuery(
          data: MediaQuery.of(context).copyWith(textScaler: scale),
          child: child!,
        );
      },
    );
  }
}

final routerProvider = Provider<GoRouter>((ref) {
  final auth = ref.watch(authControllerProvider);

  return GoRouter(
    initialLocation: '/splash',
    // Re-evaluates redirects whenever auth state changes, so a token expiring
    // mid-session bounces the user to sign-in without any screen doing it.
    refreshListenable: ref.watch(authControllerProvider.notifier),
    redirect: (context, state) {
      final isBooting = auth.isLoading;
      final signedIn = auth.valueOrNull?.isAuthenticated ?? false;
      final path = state.matchedLocation;

      if (isBooting) return path == '/splash' ? null : '/splash';

      final onAuthScreen = path.startsWith('/auth') || path == '/splash';

      if (!signedIn && !onAuthScreen) return '/auth/phone';
      if (signedIn && onAuthScreen) return '/home';
      return null;
    },
    routes: [
      GoRoute(path: '/splash', builder: (_, __) => const SplashScreen()),

      GoRoute(path: '/auth/phone', builder: (_, __) => const PhoneScreen()),
      GoRoute(
        path: '/auth/otp',
        builder: (_, state) {
          final extra = state.extra as Map<String, dynamic>? ?? const {};
          return OtpScreen(
            challengeId: extra['challengeId'] as String? ?? '',
            phone: extra['phone'] as String? ?? '',
            devCode: extra['devCode'] as String?,
          );
        },
      ),

      GoRoute(path: '/home', builder: (_, __) => const HomeShell()),

      GoRoute(path: '/book', builder: (_, __) => const BookingFlowScreen()),
      GoRoute(
        path: '/bookings/:id',
        builder: (_, state) => BookingDetailScreen(bookingId: state.pathParameters['id']!),
      ),
      GoRoute(
        path: '/track/:token',
        builder: (_, state) => TrackingScreen(trackingToken: state.pathParameters['token']!),
      ),

      GoRoute(path: '/plans', builder: (_, __) => const PlansScreen()),
      GoRoute(
        path: '/plans/:id/manage',
        builder: (_, state) => ManagePlanScreen(subscriptionId: state.pathParameters['id']!),
      ),

      GoRoute(path: '/vehicles/add', builder: (_, __) => const AddVehicleScreen()),
      GoRoute(path: '/locations/pin', builder: (_, __) => const PinLocationScreen()),
    ],
    errorBuilder: (context, state) => Scaffold(
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.explore_off_outlined, size: 48),
              const SizedBox(height: 16),
              Text('Page not found', style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 8),
              Text(state.uri.toString(), style: Theme.of(context).textTheme.bodySmall),
              const SizedBox(height: 24),
              FilledButton(onPressed: () => context.go('/home'), child: const Text('Go home')),
            ],
          ),
        ),
      ),
    ),
  );
});
