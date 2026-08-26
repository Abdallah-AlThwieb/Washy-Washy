import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_crashlytics/firebase_crashlytics.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app.dart';
import 'core/config/app_config.dart';

/// Background push handler.
///
/// Must be a top-level function — Flutter spins up a separate isolate for it,
/// so anything captured from the app's main isolate is unavailable here.
@pragma('vm:entry-point')
Future<void> _backgroundMessageHandler(RemoteMessage message) async {
  await Firebase.initializeApp();
  // Nothing to do beyond letting the system tray render it. The night-shift
  // completion push is deliberately silent (see the FCM channel config), so
  // this must not add a sound of its own.
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  await SystemChrome.setPreferredOrientations([
    DeviceOrientation.portraitUp,
    DeviceOrientation.portraitDown,
  ]);

  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      systemNavigationBarColor: Colors.transparent,
    ),
  );

  await AppConfig.initialise();

  // Firebase is optional at runtime so the app still boots against a local API
  // with no google-services.json checked in.
  var firebaseReady = false;
  try {
    await Firebase.initializeApp();
    firebaseReady = true;
  } catch (error) {
    debugPrint('Firebase unavailable — push and crash reporting disabled: $error');
  }

  if (firebaseReady) {
    FirebaseMessaging.onBackgroundMessage(_backgroundMessageHandler);

    if (AppConfig.isProduction) {
      // Route every uncaught error to Crashlytics rather than swallowing it.
      FlutterError.onError = FirebaseCrashlytics.instance.recordFlutterFatalError;
      PlatformDispatcher.instance.onError = (error, stack) {
        FirebaseCrashlytics.instance.recordError(error, stack, fatal: true);
        return true;
      };
    }
  }

  runApp(
    ProviderScope(
      overrides: [firebaseReadyProvider.overrideWithValue(firebaseReady)],
      child: const BariqApp(),
    ),
  );
}

final firebaseReadyProvider = Provider<bool>((_) => false);
