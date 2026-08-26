import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// The Cleaner app is dark-only, on purpose.
///
/// It is used almost entirely at night, often in an unlit basement, and a
/// bright screen destroys the operator's night vision before they walk back to
/// the van. Contrast is pushed higher than the customer app because the phone
/// is held at arm's length in poor light.
class CleanerTheme {
  const CleanerTheme._();

  static const accent = Color(0xFF2BC4F3);
  static const success = Color(0xFF34D399);
  static const warning = Color(0xFFFBBF24);
  static const danger = Color(0xFFF87171);
  static const surface = Color(0xFF0B1220);
  static const surfaceRaised = Color(0xFF1A2740);

  static ThemeData get dark {
    const scheme = ColorScheme.dark(
      primary: accent,
      onPrimary: Color(0xFF03202B),
      secondary: success,
      surface: surface,
      onSurface: Color(0xFFF0F5FB),
      surfaceContainerHighest: surfaceRaised,
      error: danger,
      outline: Color(0xFF35486A),
    );

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      colorScheme: scheme,
      scaffoldBackgroundColor: surface,
      textTheme: GoogleFonts.interTextTheme(Typography.whiteMountainView),
      appBarTheme: const AppBarTheme(
        backgroundColor: surface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          // Deliberately oversized: this is tapped with wet gloves on.
          minimumSize: const Size.fromHeight(60),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size.fromHeight(52),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: surfaceRaised,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide.none,
        ),
      ),
    );
  }
}
