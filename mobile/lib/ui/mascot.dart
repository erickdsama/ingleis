import 'dart:math';

import 'package:flutter/widgets.dart';

import 'theme.dart';

enum Mood { smile, oh, wow, calm }

/// The speech-bubble character. [mood] changes the mouth.
class Mascot extends StatelessWidget {
  const Mascot({super.key, this.color = C.aqua, this.size = 96, this.rotate = 0, this.mood = Mood.smile, this.dim = false});
  final Color color;
  final double size;

  /// Degrees.
  final double rotate;
  final Mood mood;
  final bool dim;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: Transform.rotate(
      angle: rotate * pi / 180,
      child: CustomPaint(size: Size(size, size * 110 / 120), painter: _MascotPainter(color, mood, dim ? const Color(0xFF6E8C89) : C.bg)),
    ),
  );
}

class _MascotPainter extends CustomPainter {
  _MascotPainter(this.color, this.mood, this.ink);
  final Color color, ink;
  final Mood mood;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 120);
    final fill = Paint()..color = color;
    final dark = Paint()..color = ink;
    Paint stroke(double w) => Paint()
      ..color = ink
      ..style = PaintingStyle.stroke
      ..strokeWidth = w
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;

    final body = Path()
      ..moveTo(60, 8)
      ..relativeCubicTo(28, 0, 50, 18, 50, 42)
      ..relativeCubicTo(0, 24, -22, 42, -50, 42)
      ..relativeCubicTo(-6, 0, -12, -1, -17, -3)
      ..lineTo(20, 102)
      ..relativeLineTo(7, -21)
      ..cubicTo(16, 73, 10, 62, 10, 50)
      ..cubicTo(10, 26, 32, 8, 60, 8)
      ..close();
    canvas.drawPath(body, fill);
    canvas.drawPath(body, stroke(4));
    for (final x in [44.0, 76.0]) {
      canvas.drawCircle(Offset(x, 44), 9, Paint()..color = C.white);
      canvas.drawCircle(Offset(x, 44), 9, stroke(3.5));
      canvas.drawCircle(Offset(x + 2, 46), 4, dark);
    }
    switch (mood) {
      case Mood.smile:
        canvas.drawPath(Path()..moveTo(48, 62)..relativeQuadraticBezierTo(12, 11, 24, 0), stroke(4));
      case Mood.calm:
        canvas.drawPath(Path()..moveTo(50, 64)..relativeQuadraticBezierTo(10, 6, 20, 0), stroke(4));
      case Mood.oh:
        canvas.drawCircle(const Offset(60, 64), 6, dark);
      case Mood.wow:
        canvas.drawOval(Rect.fromCenter(center: const Offset(60, 64), width: 18, height: 14), dark);
        canvas.drawOval(Rect.fromCenter(center: const Offset(60, 67), width: 10, height: 6), Paint()..color = C.coral);
    }
    canvas.drawPath(
      Path()
        ..moveTo(30, 30)
        ..relativeQuadraticBezierTo(4, -6, 10, -6)
        ..moveTo(80, 24)
        ..relativeQuadraticBezierTo(6, 0, 10, 6),
      stroke(3.5),
    );
  }

  @override
  bool shouldRepaint(_MascotPainter o) => o.color != color || o.mood != mood || o.ink != ink;
}
