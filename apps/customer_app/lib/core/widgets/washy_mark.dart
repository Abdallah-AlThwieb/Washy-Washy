import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/app_theme.dart';

/// The Washy Washy mark: a single squeegee sweep across a tile.
///
/// A blade pivoting from the lower corner, with two fading arcs trailing it.
/// It is drawn rather than shipped as an asset so it stays crisp at any size
/// and recolours with the surface it lands on, and it is deliberately built
/// from strokes only — it has to survive being a 16px favicon, a one-colour
/// embroidery on a polo shirt, and vinyl on the side of a van.
class WashyMark extends StatelessWidget {
  const WashyMark({
    super.key,
    this.size = 72,
    this.tile,
    this.blade,
    this.sweep,
    this.border,
  });

  final double size;

  /// The tile the sweep crosses. Defaults to the dark card, because the mark
  /// appears on espresso in both themes.
  final Color? tile;

  /// The blade itself — the one solid element.
  final Color? blade;

  /// The trailing arcs and the pivot.
  final Color? sweep;

  final Color? border;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: size,
      height: size,
      child: CustomPaint(
        painter: _MarkPainter(
          tile: tile ?? AppTheme.cardDark,
          blade: blade ?? AppTheme.darkText,
          sweep: sweep ?? AppTheme.goldLit,
          border: border ?? AppTheme.edge,
        ),
      ),
    );
  }
}

class _MarkPainter extends CustomPainter {
  const _MarkPainter({
    required this.tile,
    required this.blade,
    required this.sweep,
    required this.border,
  });

  final Color tile;
  final Color blade;
  final Color sweep;
  final Color border;

  // Authored on a 64×64 grid so the Flutter mark and the SVG on the website
  // are the same drawing rather than two similar ones.
  static const double _grid = 64;
  static const Offset _pivot = Offset(14, 54);
  static const double _start = -75 * math.pi / 180;
  static const double _sweepAngle = 63 * math.pi / 180;

  @override
  void paint(Canvas canvas, Size size) {
    final k = size.width / _grid;
    canvas.save();
    canvas.scale(k);

    final tileRect = RRect.fromRectAndRadius(
      const Rect.fromLTWH(0.8, 0.8, 62.4, 62.4),
      const Radius.circular(15),
    );
    canvas.drawRRect(tileRect, Paint()..color = tile);
    canvas.drawRRect(
      tileRect,
      Paint()
        ..color = border
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.6,
    );

    // Clip so the sweep never bleeds past the tile edge at small sizes.
    canvas.clipRRect(tileRect);

    void arc(double radius, double opacity) {
      canvas.drawArc(
        Rect.fromCircle(center: _pivot, radius: radius),
        _start,
        _sweepAngle,
        false,
        Paint()
          ..color = sweep.withValues(alpha: opacity)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..strokeCap = StrokeCap.round,
      );
    }

    arc(34, 0.5);
    arc(24, 0.3);

    canvas.drawLine(
      const Offset(16.6, 51.4),
      const Offset(41.4, 26.6),
      Paint()
        ..color = blade
        ..strokeWidth = 5.4
        ..strokeCap = StrokeCap.round,
    );

    canvas.drawCircle(const Offset(14.6, 53.4), 3.4, Paint()..color = sweep);

    canvas.restore();
  }

  @override
  bool shouldRepaint(_MarkPainter old) =>
      old.tile != tile || old.blade != blade || old.sweep != sweep || old.border != border;
}
