import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// The Cleaner app is dark-only, on purpose.
///
/// It is used almost entirely at night, often in an unlit basement, and a
/// bright screen destroys the operator's night vision before they walk back to
/// the van. Contrast is pushed higher than the customer app because the phone
/// is held at arm's length in poor light.
///
/// This is the *same* palette as the customer app, inverted — espresso and card
/// brown out of the warm neutral family, with the same antique gold. A
/// dispatcher moving between the two apps is looking at one product, not two.
/// Keep these constants in sync with `customer_app`'s `AppTheme`.
class CleanerTheme {
  const CleanerTheme._();

  // ── Matte dark ───────────────────────────────────────────────────────────

  static const Color espresso = Color(0xFF1A1815);
  static const Color raised = Color(0xFF232019);
  static const Color card = Color(0xFF2E2A22);
  static const Color edge = Color(0xFF3A342A);
  static const Color text = Color(0xFFEDE7DA);
  static const Color slate = Color(0xFF8E8A83);

  // ── Gold ─────────────────────────────────────────────────────────────────

  static const Color goldLit = Color(0xFFC9A961);
  static const Color gold = Color(0xFFA88742);

  /// The night shift is the brand, not an exception to it — so it is gold,
  /// not some separate hue bolted on beside it.
  static const Color nightAccent = goldLit;

  // ── Semantics, same earth family ─────────────────────────────────────────

  static const Color success = Color(0xFF7E9B71);
  static const Color warning = Color(0xFFD09A47);
  static const Color danger = Color(0xFFC2695A);

  /// Backwards-compatible alias: call sites referring to the old accent get
  /// gold rather than a dangling reference.
  static const Color accent = goldLit;

  static const Color surface = espresso;
  static const Color surfaceRaised = card;

  static const double radius = 4;

  static TextStyle brandFace({
    required double size,
    FontWeight weight = FontWeight.w700,
    double? height,
    Color? color,
  }) =>
      GoogleFonts.amiri(
        fontSize: size,
        fontWeight: weight,
        height: height,
        color: color,
        // A water figure that reflows its width as it counts down is unreadable
        // at arm's length.
        fontFeatures: const [FontFeature.tabularFigures()],
      );

  static ThemeData get dark {
    const scheme = ColorScheme.dark(
      primary: goldLit,
      onPrimary: espresso,
      secondary: gold,
      onSecondary: espresso,
      tertiary: goldLit,
      surface: espresso,
      onSurface: text,
      surfaceContainerHighest: card,
      error: danger,
      onError: espresso,
      outline: edge,
      outlineVariant: slate,
    );

    final base = GoogleFonts.ibmPlexSansArabicTextTheme(Typography.whiteMountainView);

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      colorScheme: scheme,
      scaffoldBackgroundColor: espresso,
      textTheme: base.copyWith(
        displaySmall: brandFace(size: 36, height: 1.2),
        headlineMedium: brandFace(size: 27, height: 1.28),
        headlineSmall: brandFace(size: 22, height: 1.3),
        titleLarge: GoogleFonts.ibmPlexSansArabic(fontSize: 17.5, fontWeight: FontWeight.w600),
        bodyLarge: GoogleFonts.ibmPlexSansArabic(fontSize: 16, height: 1.55),
        bodyMedium: GoogleFonts.ibmPlexSansArabic(fontSize: 14.5, height: 1.55),
        labelSmall: GoogleFonts.ibmPlexSansArabic(
          fontSize: 10.5,
          fontWeight: FontWeight.w500,
          letterSpacing: 1.7,
        ),
      ),

      appBarTheme: AppBarTheme(
        backgroundColor: espresso,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        titleTextStyle: brandFace(size: 22, color: text),
      ),

      cardTheme: CardThemeData(
        color: card,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(radius),
          side: const BorderSide(color: edge),
        ),
        margin: EdgeInsets.zero,
      ),

      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          // Deliberately oversized: this is tapped with wet gloves on.
          minimumSize: const Size.fromHeight(60),
          backgroundColor: goldLit,
          foregroundColor: espresso,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius)),
          textStyle: GoogleFonts.ibmPlexSansArabic(fontSize: 16.5, fontWeight: FontWeight.w700),
        ),
      ),

      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size.fromHeight(52),
          foregroundColor: text,
          side: const BorderSide(color: edge),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius)),
          textStyle: GoogleFonts.ibmPlexSansArabic(fontSize: 15, fontWeight: FontWeight.w600),
        ),
      ),

      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: goldLit,
          textStyle: GoogleFonts.ibmPlexSansArabic(fontSize: 15, fontWeight: FontWeight.w600),
        ),
      ),

      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: raised,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radius),
          borderSide: const BorderSide(color: edge),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radius),
          borderSide: const BorderSide(color: edge),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radius),
          borderSide: const BorderSide(color: goldLit, width: 2),
        ),
      ),

      chipTheme: ChipThemeData(
        backgroundColor: raised,
        selectedColor: gold.withValues(alpha: 0.28),
        side: const BorderSide(color: edge),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius)),
        labelStyle: GoogleFonts.ibmPlexSansArabic(fontSize: 13.5, fontWeight: FontWeight.w600),
      ),

      dividerTheme: const DividerThemeData(color: edge, thickness: 1, space: 1),

      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: card,
        contentTextStyle: GoogleFonts.ibmPlexSansArabic(fontSize: 14.5, color: text),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius)),
      ),

      progressIndicatorTheme: const ProgressIndicatorThemeData(
        color: goldLit,
        linearTrackColor: edge,
      ),
    );
  }
}
