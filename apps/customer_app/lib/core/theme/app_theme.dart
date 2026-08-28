import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';

/// Washy Washy's visual identity: matte tile, warm neutral, gold.
///
/// The surface is a limestone tile, not a screen pretending to be one — an
/// off-white beige carrying real tonal variation rather than a flat fill. Gold
/// is the only accent and it is antique, not bright. Nothing here glows,
/// gradients, or glosses: a matte brand that needs a gradient to look good is
/// not actually matte.
///
/// Light is the brand. Dark is the same family inverted to espresso, for the
/// phone that is held in a dark car at 2 AM — the palette does not change, only
/// which end of it carries the ground.
class AppTheme {
  const AppTheme._();

  // ── The tile: warm neutral ramp ──────────────────────────────────────────

  static const Color chalk = Color(0xFFFBF8F3);
  static const Color bone = Color(0xFFF4EFE6);
  static const Color tile = Color(0xFFEAE3D7);
  static const Color sand = Color(0xFFDED5C6);
  static const Color greige = Color(0xFFCFC5B3);
  static const Color stone = Color(0xFFC3BDB2);

  /// Two greys cut through the beige so the palette never reads monotone.
  static const Color ash = Color(0xFFB8B4AC);
  static const Color slate = Color(0xFF8E8A83);

  // ── Ink ──────────────────────────────────────────────────────────────────

  static const Color ink = Color(0xFF2A2622);
  static const Color ink2 = Color(0xFF4A443C);
  /// Darkened from #7A7268, which measured 3.7:1 on tile and failed AA for
  /// body-sized text. This is 4.7:1 on tile and 5.2:1 on bone.
  static const Color ink3 = Color(0xFF6B6459);

  // ── Matte dark, same family ──────────────────────────────────────────────

  static const Color espresso = Color(0xFF1A1815);
  static const Color raised = Color(0xFF232019);
  static const Color cardDark = Color(0xFF2E2A22);
  static const Color edge = Color(0xFF3A342A);
  static const Color darkText = Color(0xFFEDE7DA);

  // ── Gold, in three weights ───────────────────────────────────────────────

  /// On dark surfaces only.
  static const Color goldLit = Color(0xFFC9A961);

  /// Rules, the mark, the night-shift marker. Structural, never text on beige.
  static const Color gold = Color(0xFFA88742);

  /// The only gold that may carry text on a light surface. #A88742 measures
  /// 2.7:1 on tile and fails outright; this one is 4.8:1 and passes AA.
  static const Color goldInk = Color(0xFF7A5F26);

  // ── Semantics, kept in the same earth family ─────────────────────────────

  static const Color olive = Color(0xFF5F7355);
  static const Color amber = Color(0xFFB07C2E);
  static const Color brick = Color(0xFF9E4A3C);

  /// Reserved for night-shift UI so the USP stays instantly legible. Gold, not
  /// a separate hue — the night shift is the brand, not an exception to it.
  static const Color nightAccent = gold;

  // ── Semantic aliases ─────────────────────────────────────────────────────

  static const Color success = olive;
  static const Color warning = amber;
  static const Color danger = brick;

  /// The night panel and the splash sit on espresso in *both* themes, so a
  /// widget painting onto them asks for this rather than the scheme surface.
  static const Color surfaceDark = espresso;

  // ── Brightness-aware accents ─────────────────────────────────────────────

  /// Gold that is safe to put text or an icon in.
  ///
  /// No single gold works on both grounds: [gold] is 2.7:1 on tile and [goldInk]
  /// is 2.9:1 on espresso — both fail. So the choice has to be made against the
  /// surface actually being painted, which is why this is a function and not a
  /// constant.
  static Color goldOn(Brightness brightness) =>
      brightness == Brightness.dark ? goldLit : goldInk;

  /// A calm, readable neutral for states that are merely *booked* — reserving
  /// gold for what is happening right now.
  static Color neutralOn(Brightness brightness) =>
      brightness == Brightness.dark ? slate : ink2;

  // ── Shape ────────────────────────────────────────────────────────────────

  /// Matte wants a crisp edge. A 20dp radius reads soft and plastic; 4dp reads
  /// like a cut tile, which is the point.
  static const double radius = 4;

  // ── Typography ───────────────────────────────────────────────────────────

  /// Amiri carries the brand and every number. It is an Arabic naskh face with
  /// actual heritage rather than a Latin font that happens to ship Arabic
  /// glyphs, which is what the previous Cairo setting was.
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
        // Prices and plate numbers must not shuffle width as digits change.
        fontFeatures: const [FontFeature.tabularFigures()],
      );

  static TextTheme _textTheme(Brightness brightness) {
    final base = brightness == Brightness.dark
        ? Typography.whiteMountainView
        : Typography.blackMountainView;

    // IBM Plex Sans Arabic for anything read quickly, in either script.
    return GoogleFonts.ibmPlexSansArabicTextTheme(base).copyWith(
      displaySmall: brandFace(size: 34, height: 1.25),
      headlineMedium: brandFace(size: 26, height: 1.3),
      headlineSmall: brandFace(size: 21, height: 1.3),
      titleLarge: GoogleFonts.ibmPlexSansArabic(fontSize: 17, fontWeight: FontWeight.w600),
      titleMedium: GoogleFonts.ibmPlexSansArabic(fontSize: 15, fontWeight: FontWeight.w600),
      bodyLarge: GoogleFonts.ibmPlexSansArabic(fontSize: 15.5, height: 1.6),
      bodyMedium: GoogleFonts.ibmPlexSansArabic(fontSize: 14, height: 1.6),
      bodySmall: GoogleFonts.ibmPlexSansArabic(fontSize: 12, height: 1.5),
      labelLarge: GoogleFonts.ibmPlexSansArabic(fontSize: 14.5, fontWeight: FontWeight.w600),
      labelSmall: GoogleFonts.ibmPlexSansArabic(
        fontSize: 10.5,
        fontWeight: FontWeight.w500,
        letterSpacing: 1.7,
      ),
    );
  }

  // ── Themes ───────────────────────────────────────────────────────────────

  static ThemeData get light {
    const scheme = ColorScheme.light(
      // The primary button is ink, not gold: gold cannot carry a label on
      // beige at any accessible contrast.
      primary: ink,
      onPrimary: bone,
      secondary: goldInk,
      onSecondary: chalk,
      tertiary: gold,
      surface: tile,
      onSurface: ink,
      surfaceContainerHighest: chalk,
      error: brick,
      onError: chalk,
      outline: greige,
      outlineVariant: ash,
    );

    return _build(scheme, Brightness.light);
  }

  static ThemeData get dark {
    const scheme = ColorScheme.dark(
      // Inverted: on espresso, gold finally has the contrast to be the action.
      primary: goldLit,
      onPrimary: espresso,
      secondary: gold,
      onSecondary: espresso,
      tertiary: goldLit,
      surface: espresso,
      onSurface: darkText,
      surfaceContainerHighest: cardDark,
      error: brick,
      onError: darkText,
      outline: edge,
      outlineVariant: slate,
    );

    return _build(scheme, Brightness.dark);
  }

  static ThemeData _build(ColorScheme scheme, Brightness brightness) {
    final isDark = brightness == Brightness.dark;
    final text = _textTheme(brightness);

    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      brightness: brightness,
      scaffoldBackgroundColor: scheme.surface,
      textTheme: text,

      appBarTheme: AppBarTheme(
        backgroundColor: scheme.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        centerTitle: false,
        titleTextStyle: brandFace(size: 21, color: scheme.onSurface),
        systemOverlayStyle: isDark
            ? SystemUiOverlayStyle.light.copyWith(statusBarColor: Colors.transparent)
            : SystemUiOverlayStyle.dark.copyWith(statusBarColor: Colors.transparent),
      ),

      cardTheme: CardThemeData(
        color: scheme.surfaceContainerHighest,
        surfaceTintColor: Colors.transparent,
        // Matte does not cast a soft drop shadow. A hairline does the work.
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(radius),
          side: BorderSide(color: scheme.outline),
        ),
        margin: EdgeInsets.zero,
      ),

      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size.fromHeight(56),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius)),
          textStyle: GoogleFonts.ibmPlexSansArabic(fontSize: 15.5, fontWeight: FontWeight.w600),
        ),
      ),

      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size.fromHeight(52),
          foregroundColor: scheme.onSurface,
          side: BorderSide(color: isDark ? scheme.outline : ink),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius)),
          textStyle: GoogleFonts.ibmPlexSansArabic(fontSize: 14.5, fontWeight: FontWeight.w600),
        ),
      ),

      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: isDark ? goldLit : goldInk,
          textStyle: GoogleFonts.ibmPlexSansArabic(fontSize: 14.5, fontWeight: FontWeight.w600),
        ),
      ),

      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: isDark ? raised : sand,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radius),
          borderSide: BorderSide(color: scheme.outline),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radius),
          borderSide: BorderSide(color: scheme.outline),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radius),
          borderSide: BorderSide(color: isDark ? goldLit : goldInk, width: 2),
        ),
        errorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(radius),
          borderSide: BorderSide(color: scheme.error),
        ),
        labelStyle: TextStyle(color: isDark ? slate : ink3),
      ),

      chipTheme: ChipThemeData(
        backgroundColor: isDark ? raised : sand,
        selectedColor: isDark ? gold.withValues(alpha: 0.26) : gold.withValues(alpha: 0.20),
        side: BorderSide(color: scheme.outline),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius)),
        labelStyle: GoogleFonts.ibmPlexSansArabic(fontSize: 13.5, fontWeight: FontWeight.w600),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      ),

      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: isDark ? raised : chalk,
        surfaceTintColor: Colors.transparent,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(radius)),
        ),
        showDragHandle: true,
      ),

      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: isDark ? raised : chalk,
        surfaceTintColor: Colors.transparent,
        indicatorColor: gold.withValues(alpha: isDark ? 0.28 : 0.22),
        indicatorShape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius)),
        height: 68,
        labelTextStyle: WidgetStatePropertyAll(
          GoogleFonts.ibmPlexSansArabic(fontSize: 11.5, fontWeight: FontWeight.w600),
        ),
      ),

      dividerTheme: DividerThemeData(color: scheme.outline, thickness: 1, space: 1),

      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: isDark ? cardDark : ink,
        contentTextStyle: GoogleFonts.ibmPlexSansArabic(fontSize: 14, color: darkText),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius)),
      ),

      progressIndicatorTheme: ProgressIndicatorThemeData(
        color: isDark ? goldLit : goldInk,
        linearTrackColor: isDark ? edge : greige,
      ),
    );
  }

  /// Google Maps night style, in the same warm neutrals. A blue-grey map inside
  /// an espresso app is the seam that gives away a reskin.
  static const String mapNightStyle = '''
[
  {"elementType":"geometry","stylers":[{"color":"#232019"}]},
  {"elementType":"labels.text.fill","stylers":[{"color":"#8e8a83"}]},
  {"elementType":"labels.text.stroke","stylers":[{"color":"#1a1815"}]},
  {"featureType":"poi","stylers":[{"visibility":"off"}]},
  {"featureType":"road","elementType":"geometry","stylers":[{"color":"#2e2a22"}]},
  {"featureType":"road.arterial","elementType":"geometry","stylers":[{"color":"#3a342a"}]},
  {"featureType":"road.highway","elementType":"geometry","stylers":[{"color":"#4a443c"}]},
  {"featureType":"transit","stylers":[{"visibility":"off"}]},
  {"featureType":"water","elementType":"geometry","stylers":[{"color":"#14120f"}]}
]
''';

  /// Daytime map, tuned to the tile so the light theme has no seam either.
  static const String mapDayStyle = '''
[
  {"elementType":"geometry","stylers":[{"color":"#eae3d7"}]},
  {"elementType":"labels.text.fill","stylers":[{"color":"#7a7268"}]},
  {"elementType":"labels.text.stroke","stylers":[{"color":"#f4efe6"}]},
  {"featureType":"poi","stylers":[{"visibility":"off"}]},
  {"featureType":"road","elementType":"geometry","stylers":[{"color":"#fbf8f3"}]},
  {"featureType":"road.arterial","elementType":"geometry","stylers":[{"color":"#f4efe6"}]},
  {"featureType":"road.highway","elementType":"geometry","stylers":[{"color":"#ded5c6"}]},
  {"featureType":"transit","stylers":[{"visibility":"off"}]},
  {"featureType":"water","elementType":"geometry","stylers":[{"color":"#c3bdb2"}]}
]
''';
}
