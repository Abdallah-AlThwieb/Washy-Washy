import 'dart:io';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Build-time and device-level configuration.
///
/// The API base URL comes from `--dart-define` so one codebase produces the
/// dev, staging and production builds without a secrets file that can be
/// committed by accident:
///
///   flutter build appbundle \
///     --dart-define=API_BASE_URL=https://api.washywashy.jo \
///     --dart-define=MAPS_API_KEY=...
class AppConfig {
  const AppConfig._();

  static const String apiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    // 10.0.2.2 is the host loopback as seen from the Android emulator.
    defaultValue: 'http://10.0.2.2:8080',
  );

  static const String environment = String.fromEnvironment('ENV', defaultValue: 'development');

  static bool get isProduction => environment == 'production';

  /// Jordan support line, shown on every failure screen.
  static const String supportWhatsApp = String.fromEnvironment(
    'SUPPORT_WHATSAPP',
    defaultValue: '+962790000000',
  );

  // ── Runtime values, resolved once ────────────────────────────────────────

  static String _version = '1.0.0';
  static String _deviceId = '';
  static String locale = 'ar';

  static String get version => _version;

  static Future<void> initialise() async {
    final info = await PackageInfo.fromPlatform();
    _version = '${info.version}+${info.buildNumber}';

    final prefs = await SharedPreferences.getInstance();
    locale = prefs.getString('locale') ?? _systemLocale();

    _deviceId = await _resolveDeviceId(prefs);
  }

  static Future<void> setLocale(String value) async {
    locale = value;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('locale', value);
  }

  static Future<String> deviceId() async {
    if (_deviceId.isNotEmpty) return _deviceId;
    _deviceId = await _resolveDeviceId(await SharedPreferences.getInstance());
    return _deviceId;
  }

  /// Arabic unless the phone is explicitly set to English — the Jordanian
  /// default should not be the foreign language.
  static String _systemLocale() {
    final tag = Platform.localeName.toLowerCase();
    return tag.startsWith('en') ? 'en' : 'ar';
  }

  /// A stable per-install identifier.
  ///
  /// Deliberately NOT the hardware id: Android's ANDROID_ID and iOS's
  /// identifierForVendor are either unstable or policy-sensitive, and Google
  /// Play treats persistent hardware identifiers as personal data. A random
  /// id generated on first launch and kept in preferences does everything we
  /// need (session hygiene, "sign out of other devices") and disappears when
  /// the user uninstalls, which is the correct privacy behaviour.
  static Future<String> _resolveDeviceId(SharedPreferences prefs) async {
    final existing = prefs.getString('device_id');
    if (existing != null) return existing;

    final plugin = DeviceInfoPlugin();
    final label = Platform.isAndroid
        ? (await plugin.androidInfo).model
        : Platform.isIOS
            ? (await plugin.iosInfo).utsname.machine
            : 'unknown';

    final generated =
        '${label.replaceAll(RegExp(r'[^a-zA-Z0-9]'), '')}-'
        '${DateTime.now().microsecondsSinceEpoch.toRadixString(36)}';

    await prefs.setString('device_id', generated);
    return generated;
  }
}
