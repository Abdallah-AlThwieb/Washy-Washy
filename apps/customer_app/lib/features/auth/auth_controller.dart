import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../data/repository.dart';

/// Authentication state.
///
/// Extends [ChangeNotifier] as well as being an [AsyncNotifier] so GoRouter
/// can use it as a `refreshListenable` — that is what makes a token expiring
/// mid-session bounce the user to sign-in without any individual screen
/// having to check.
class AuthState {
  const AuthState({required this.isAuthenticated, this.profile});

  final bool isAuthenticated;
  final Map<String, dynamic>? profile;

  String? get fullName => profile?['fullName'] as String?;
  String? get phone => profile?['phone'] as String?;
  bool get isArabic => (profile?['locale'] as String?) != 'en';

  List<dynamic> get vehicles => profile?['vehicles'] as List<dynamic>? ?? const [];
  List<dynamic> get locations => profile?['locations'] as List<dynamic>? ?? const [];

  int get walletBalanceFils =>
      (profile?['wallet'] as Map<String, dynamic>?)?['balanceFils'] as int? ?? 0;

  int get unreadNotifications => profile?['unreadNotifications'] as int? ?? 0;

  /// A first-run user has no car yet — the booking flow needs one before it
  /// can quote anything, so onboarding routes them straight to Add Vehicle.
  bool get needsOnboarding => isAuthenticated && vehicles.isEmpty;

  static const signedOut = AuthState(isAuthenticated: false);
}

final authControllerProvider =
    AsyncNotifierProvider<AuthController, AuthState>(AuthController.new);

class AuthController extends AsyncNotifier<AuthState> with ChangeNotifier {
  @override
  Future<AuthState> build() async {
    final repo = ref.watch(repositoryProvider);

    if (!await repo.hasSession()) return AuthState.signedOut;

    try {
      final profile = await repo.profile();
      return AuthState(isAuthenticated: true, profile: profile);
    } catch (_) {
      // A stored refresh token that the server no longer honours (revoked,
      // account deleted, family invalidated) must not wedge the app on a
      // spinner — fall through to signed-out and let the user start again.
      await repo.signOut();
      return AuthState.signedOut;
    }
  }

  Future<({String challengeId, int expiresIn, String? devCode})> requestOtp(String phone) {
    return ref.read(repositoryProvider).requestOtp(phone);
  }

  Future<void> verifyOtp({required String challengeId, required String code}) async {
    state = const AsyncValue.loading();
    notifyListeners();

    try {
      final repo = ref.read(repositoryProvider);
      await repo.verifyOtp(challengeId: challengeId, code: code);
      final profile = await repo.profile();
      state = AsyncValue.data(AuthState(isAuthenticated: true, profile: profile));
    } catch (error, stack) {
      // Keep the user on the OTP screen with the server's message rather than
      // dumping them back to the phone step and making them start over.
      state = const AsyncValue.data(AuthState.signedOut);
      notifyListeners();
      Error.throwWithStackTrace(error, stack);
    }
    notifyListeners();
  }

  Future<void> refreshProfile() async {
    final current = state.valueOrNull;
    if (current?.isAuthenticated != true) return;
    try {
      final profile = await ref.read(repositoryProvider).profile();
      state = AsyncValue.data(AuthState(isAuthenticated: true, profile: profile));
      notifyListeners();
    } catch (_) {
      // A failed refresh is not a reason to sign someone out — keep what we have.
    }
  }

  Future<void> signOut() async {
    await ref.read(repositoryProvider).signOut();
    state = const AsyncValue.data(AuthState.signedOut);
    notifyListeners();
  }
}
