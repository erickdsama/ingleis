import 'package:material_ui/material_ui.dart';

/// "Tarjetas": charcoal background, stacked colored cards, condensed uppercase titles, mono labels
/// and speech-bubble mascots. Same values as `web/src/styles.css`.
abstract final class C {
  static const bg = Color(0xFF1C1C1C);
  static const surface = Color(0xFF2A2A2A);
  static const line = Color(0xFF3A3A3A);
  static const muted = Color(0xFF9A9A9A);
  static const coral = Color(0xFFF47B6B);
  static const periwinkle = Color(0xFF706DFF);
  static const mustard = Color(0xFFF7C84B);
  static const aqua = Color(0xFFBDEDEA);
  static const white = Color(0xFFFFFFFF);

  /// Text color that reads on [bg].
  static Color on(Color bg) => bg == C.bg || bg == surface || bg == periwinkle ? white : C.bg;
}

/// Titles are written in normal case and shown in capitals (see [Display]).
TextStyle displayStyle(double size, {Color? color, double height = 0.98}) => TextStyle(fontFamily: 'Barlow Condensed', fontWeight: FontWeight.w700, fontSize: size, height: height, color: color);

TextStyle monoStyle({double size = 12, Color? color}) => TextStyle(fontFamily: 'JetBrains Mono', fontSize: size, height: 1.3, letterSpacing: 0.24, color: color);

ThemeData buildTheme() => ThemeData(
  brightness: Brightness.dark,
  scaffoldBackgroundColor: C.bg,
  fontFamily: 'Inter',
  colorScheme: const ColorScheme.dark(surface: C.bg, primary: C.coral, onPrimary: C.bg, secondary: C.aqua, error: C.coral),
  splashFactory: NoSplash.splashFactory,
  highlightColor: Colors.transparent,
  textSelectionTheme: const TextSelectionThemeData(cursorColor: C.coral),
);
