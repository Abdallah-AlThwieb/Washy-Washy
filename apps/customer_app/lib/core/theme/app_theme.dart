import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';

/// Bariq's visual identity.
///
/// Dark is the primary theme, not an afterthought. The core promise is a wash
/// that happens at night, so the app is most often opened either late at night
/// (booking) or first thing in the morning (looking at the photos). A bright
/// white screen at 1 AM is hostile.
///
/// The palette is deep navy rather than pure black: it stays readable in a car
/// at night without the harsh contrast of OLED black, and it keeps the water
/// blues legible as accents.
class AppTheme {
  const AppTheme._();

  // ── Brand ────────────────────────────────────────────────────────────────

  /// "Bariq" (بريق) means gleam. The accent is the shine on a wet panel.
  static const Color brandPrimary = Color(0xFF2BC4F3);
  static const Color brandPrimaryDeep = Color(0xFF0E8FBF);
  static const Color brandAccent = Color(0xFF7CF6D0);

  /// Reserved exclusively for night-shift UI so the USP is instantly legible.
  static const Color nightAccent = Color(0xFF8B7CF6);

  static const Color surfaceDark = Color(0xFF0B1220);
  static const Color surfaceDarkElevated = Color(0xFF141E32);
  static const Color surfaceDarkCard = Color(0xFF1A2740);

  static const Color success = Color(0xFF34D399);
  static const Color warning = Color(0xFFFBBF24);
  static const Color danger = Color(0xFFF87171);

  // ── Typography ───────────────────────────────────────────────────────────

  /// Cairo covers Arabic and Latin in one family, so switching locale changes
  /// direction without changing the type colour of the page.
  static TextTheme _textTheme(Brightness brightness) {
    final base = brightness == Brightness.dark
        ? Typography.whiteMountainView
        : Typography.blackMountainView;

    return GoogleFonts.cairoTextTheme(base).copyWith(
      displaySmall: GoogleFonts.cairo(fontSize: 32, fontWeight: FontWeight.w700, height: 1.2),
      headlineMedium: GoogleFonts.cairo(fontSize: 24, fontWeight: FontWeight.w700, height: 1.25),
      headlineSmall: GoogleFonts.cairo(fontSize: 20, fontWeight: FontWeight.w600, height: 1.3),
      titleLarge: GoogleFonts.cairo(fontSize: 18, fontWeight: FontWeight.w600),
      titleMedium: GoogleFonts.cairo(fontSize: 16, fontWeight: FontWeight.w600),
      bodyLarge: GoogleFonts.cairo(fontSize: 16, height: 1.5),
      bodyMedium: GoogleFonts.cairo(fontSize: 14, height: 1.5),
      bodySmall: GoogleFonts.cairo(fontSize: 12, height: 1.4),
      labelLarge: GoogleFonts.cairo(fontSize: 15, fontWeight: FontWeight.w600),
    );
  }

  // ── Themes ───────────────────────────────────────────────────────────────

  static ThemeData get dark {
    const scheme = ColorScheme.dark(
      primary: brandPrimary,
      onPrimary: Color(0xFF03202B),
      secondary: brandAccent,
      onSecondary: Color(0xFF03202B),
      tertiary: nightAccent,
      surface: surfaceDark,
      onSurface: Color(0xFFE8EDF5),
      surfaceContainerHighest: surfaceDarkCard,
      error: danger,
      outline: Color(0xFF2C3B57),
    );

    return _build(scheme, Brightness.dark);
  }

  static ThemeData get light {
    const scheme = ColorScheme.light(
      primary: brandPrimaryDeep,
      onPrimary: Colors.white,
      secondary: Color(0xFF0FA37F),
      onSecondary: Colors.white,
      tertiary: Color(0xFF6D5AE0),
      surface: Color(0xFFF7FAFD),
      onSurface: Color(0xFF0B1220),
      surfaceContainerHighest: Colors.white,
      error: Color(0xFFDC2626),
      outline: Color(0xFFD3DEEB),
    );

    return _build(scheme, Brightness.light);
  }

  static ThemeData _build(ColorScheme scheme, Brightness brightness) {
    final isDark = brightness == Brightness.dark;

    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      brightness: brightness,
      scaffoldBackgroundColor: scheme.surface,
      textTheme: _textTheme(brightness),

      appBarTheme: AppBarTheme(
        backgroundColor: scheme.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        centerTitle: false,
        titleTextStyle: GoogleFonts.cairo(
          fontSize: 20,
          fontWeight: FontWeight.w700,
          color: scheme.onSurface,
        ),
        systemOverlayStyle: isDark
            ? SystemUiOverlayStyle.light.copyWith(statusBarColor: Colors.transparent)
            : SystemUiOverlayStyle.dark.copyWith(statusBarColor: Colors.transparent),
      ),

      cardTheme: CardThemeData(
        color: scheme.surfaceContainerHighest,
        surfaceTintColor: Colors.transparent,
        elevation: isDark ? 0 : 1,
        shadowColor: Colors.black.withValues(alpha: 0.06),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          // A hairline border does the work elevation would in light mode,
          // without the muddy grey wash Material puts over dark surfaces.
          side: isDark ? BorderSide(color: scheme.outline.withValues(alpha: 0.5)) : BorderSide.none,
        ),
        margin: EdgeInsets.zero,
      ),

      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          // 56dp keeps the primary action comfortably tappable one-handed.
          minimumSize: const Size.fromHeight(56),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          textStyle: GoogleFonts.cairo(fontSize: 16, fontWeight: FontWeight.w700),
        ),
      ),

      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size.fromHeight(52),
          side: BorderSide(color: scheme.outline),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          textStyle: GoogleFonts.cairo(fontSize: 15, fontWeight: FontWeight.w600),
        ),
      ),

      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: isDark ? surfaceDarkElevated : Colors.white,
        contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 18),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: scheme.outline),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: scheme.outline),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: scheme.primary, width: 2),
        ),
        errorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: scheme.error),
        ),
      ),

      chipTheme: ChipThemeData(
        backgroundColor: isDark ? surfaceDarkElevated : const Color(0xFFEDF3F9),
        selectedColor: scheme.primary.withValues(alpha: 0.18),
        side: BorderSide(color: scheme.outline.withValues(alpha: 0.6)),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        labelStyle: GoogleFonts.cairo(fontSize: 14, fontWeight: FontWeight.w600),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      ),

      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: isDark ? surfaceDarkElevated : Colors.white,
        surfaceTintColor: Colors.transparent,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
        ),
        showDragHandle: true,
      ),

      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: isDark ? surfaceDarkElevated : Colors.white,
        surfaceTintColor: Colors.transparent,
        indicatorColor: scheme.primary.withValues(alpha: 0.16),
        height: 68,
        labelTextStyle: WidgetStatePropertyAll(
          GoogleFonts.cairo(fontSize: 12, fontWeight: FontWeight.w600),
        ),
      ),

      dividerTheme: DividerThemeData(color: scheme.outline.withValues(alpha: 0.5), thickness: 1),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
    );
  }

  /// Google Maps night style — the tracking map has to match the app at 2 AM.
  static const String mapNightStyle = '''
[
  {"elementType":"geometry","stylers":[{"color":"#1a2740"}]},
  {"elementType":"labels.text.fill","stylers":[{"color":"#8ba3c7"}]},
  {"elementType":"labels.text.stroke","stylers":[{"color":"#0b1220"}]},
  {"featureType":"poi","stylers":[{"visibility":"off"}]},
  {"featureType":"road","elementType":"geometry","stylers":[{"color":"#243450"}]},
  {"featureType":"road.arterial","elementType":"geometry","stylers":[{"color":"#2c3f60"}]},
  {"featureType":"road.highway","elementType":"geometry","stylers":[{"color":"#3a5178"}]},
  {"featureType":"transit","stylers":[{"visibility":"off"}]},
  {"featureType":"water","elementType":"geometry","stylers":[{"color":"#0a1a2a"}]}
]
''';
}
