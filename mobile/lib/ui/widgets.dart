import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../core/i18n.dart';
import '../core/models.dart' show Choice;
import 'theme.dart';

/// A title in capitals.
class Display extends StatelessWidget {
  const Display(this.text, {super.key, this.size = 22, this.color, this.maxLines, this.header = false});
  final String text;
  final double size;
  final Color? color;
  final int? maxLines;
  final bool header;

  @override
  Widget build(BuildContext context) => Semantics(
    header: header,
    label: text,
    excludeSemantics: true,
    child: Text(text.toUpperCase(), maxLines: maxLines, overflow: maxLines == null ? null : TextOverflow.ellipsis, style: displayStyle(size, color: color, height: size < 30 ? 1.05 : 0.98)),
  );
}

/// A small label in capitals.
class Mono extends StatelessWidget {
  const Mono(this.text, {super.key, this.color, this.size = 12, this.caps = true, this.maxLines, this.align});
  final String text;
  final Color? color;
  final double size;
  final bool caps;
  final int? maxLines;
  final TextAlign? align;

  @override
  Widget build(BuildContext context) => Text(caps ? text.toUpperCase() : text, semanticsLabel: text, maxLines: maxLines, textAlign: align, overflow: maxLines == null ? null : TextOverflow.ellipsis, style: monoStyle(size: size, color: color));
}

class Body extends StatelessWidget {
  const Body(this.text, {super.key, this.size = 15, this.color, this.bold = false, this.strike = false, this.align});
  final String text;
  final double size;
  final Color? color;
  final bool bold, strike;
  final TextAlign? align;

  @override
  Widget build(BuildContext context) => Text(text, textAlign: align, style: TextStyle(fontSize: size, height: 1.42, letterSpacing: 0, color: color, fontWeight: bold ? FontWeight.w600 : null, decoration: strike ? TextDecoration.lineThrough : null));
}

class ErrorText extends StatelessWidget {
  const ErrorText(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => Semantics(liveRegion: true, child: Body(text, size: 14, color: C.coral));
}

List<Widget> _spaced(List<Widget> children, double gap, {bool horizontal = false}) => [
  for (final (i, w) in children.indexed) ...[if (i > 0) SizedBox(width: horizontal ? gap : null, height: horizontal ? null : gap), w],
];

/// A column with even gaps.
class Gap extends StatelessWidget {
  const Gap(this.children, {super.key, this.gap = 8, this.cross = CrossAxisAlignment.start, this.main = MainAxisAlignment.start});
  final List<Widget> children;
  final double gap;
  final CrossAxisAlignment cross;
  final MainAxisAlignment main;
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: cross, mainAxisAlignment: main, mainAxisSize: MainAxisSize.min, children: _spaced(children, gap));
}

/// Two tiles side by side, equally tall.
class Pair extends StatelessWidget {
  const Pair(this.a, this.b, {super.key});
  final Widget a, b;
  @override
  Widget build(BuildContext context) => IntrinsicHeight(
    child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [Expanded(child: a), const SizedBox(width: 12), Expanded(child: b)]),
  );
}

/// Shrinks a little while pressed; there is no ripple in this look.
class Tap extends StatefulWidget {
  const Tap({super.key, required this.onTap, required this.child, this.label, this.selected});
  final VoidCallback? onTap;
  final Widget child;
  final String? label;
  final bool? selected;
  @override
  State<Tap> createState() => _TapState();
}

class _TapState extends State<Tap> {
  bool _down = false;
  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    enabled: widget.onTap != null,
    label: widget.label,
    selected: widget.selected,
    child: GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: widget.onTap,
      onTapDown: widget.onTap == null ? null : (_) => setState(() => _down = true),
      onTapUp: (_) => setState(() => _down = false),
      onTapCancel: () => setState(() => _down = false),
      child: AnimatedScale(scale: _down ? 0.98 : 1, duration: const Duration(milliseconds: 90), child: widget.child),
    ),
  );
}

class Bubble extends StatelessWidget {
  const Bubble({super.key, required this.child, this.color = C.surface, this.onTap, this.padding = const EdgeInsets.symmetric(horizontal: 18, vertical: 16), this.radius = 26, this.minHeight = 0, this.dashed = false});
  final Widget child;
  final Color color;
  final VoidCallback? onTap;
  final EdgeInsets padding;
  final double radius, minHeight;

  /// An outline instead of a filled card, for secondary notes.
  final bool dashed;

  @override
  Widget build(BuildContext context) {
    final ink = dashed ? C.muted : C.on(color);
    final box = Container(
      width: double.infinity,
      constraints: BoxConstraints(minHeight: minHeight),
      padding: padding,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(color: dashed ? null : color, borderRadius: BorderRadius.circular(radius), border: dashed ? Border.all(color: C.line, width: 1.5) : null),
      child: DefaultTextStyle.merge(
        style: TextStyle(color: ink),
        child: IconTheme.merge(data: IconThemeData(color: ink), child: child),
      ),
    );
    return onTap == null ? box : Tap(onTap: onTap, child: box);
  }
}

/// Line icons of the web app, on a 24x24 grid.
enum Ico { arrow, back, mic, home, talk, review, stats, pause, play, hand, check, close }

class Glyph extends StatelessWidget {
  const Glyph(this.icon, {super.key, this.size = 18, this.color, this.stroke = 2.2});
  final Ico icon;
  final double size, stroke;
  final Color? color;
  @override
  Widget build(BuildContext context) => CustomPaint(size: Size.square(size), painter: _GlyphPainter(icon, color ?? IconTheme.of(context).color ?? C.white, stroke));
}

class _GlyphPainter extends CustomPainter {
  _GlyphPainter(this.icon, this.color, this.stroke);
  final Ico icon;
  final Color color;
  final double stroke;

  /// Points joined by straight lines; null starts a new line.
  static const _lines = <Ico, List<List<double>?>>{
    Ico.arrow: [[7, 17], [17, 7], null, [8, 7], [17, 7], [17, 16]],
    Ico.back: [[19, 12], [5, 12], null, [11, 6], [5, 12], [11, 18]],
    Ico.home: [[4, 11], [12, 4], [20, 11], [20, 20], [15, 20], [15, 14], [9, 14], [9, 20], [4, 20], [4, 11]],
    Ico.talk: [[4, 5], [20, 5], [20, 16], [9, 16], [4, 20], [4, 5]],
    Ico.stats: [[4, 19], [9, 13], [13, 16], [20, 7]],
    Ico.pause: [[9, 5], [9, 19], null, [15, 5], [15, 19]],
    Ico.play: [[8, 5], [19, 12], [8, 19], [8, 5]],
    Ico.check: [[5, 12], [10, 17], [19, 7]],
    Ico.close: [[6, 6], [18, 18], null, [18, 6], [6, 18]],
  };

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 24);
    final p = Path();
    switch (icon) {
      case Ico.mic:
        p
          ..addRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(9, 3, 6, 11), const Radius.circular(3)))
          ..moveTo(5, 11)
          ..arcToPoint(const Offset(19, 11), radius: const Radius.circular(7), clockwise: false)
          ..moveTo(12, 18)
          ..lineTo(12, 21);
      case Ico.review:
        p
          ..moveTo(4, 12)
          ..arcToPoint(const Offset(7, 5.7), radius: const Radius.circular(8), largeArc: true, clockwise: false)
          ..moveTo(4, 4)
          ..lineTo(4, 8)
          ..lineTo(8, 8);
      case Ico.hand:
        p
          ..moveTo(8, 13)
          ..lineTo(8, 5.5)
          ..arcToPoint(const Offset(11, 5.5), radius: const Radius.circular(1.5))
          ..lineTo(11, 11)
          ..moveTo(11, 4.5)
          ..arcToPoint(const Offset(14, 4.5), radius: const Radius.circular(1.5))
          ..lineTo(14, 11)
          ..moveTo(14, 6)
          ..arcToPoint(const Offset(17, 6), radius: const Radius.circular(1.5))
          ..lineTo(17, 13)
          ..relativeCubicTo(0, 4, -2.5, 7, -6.5, 7)
          ..relativeCubicTo(-3, 0, -4.5, -1.5, -6, -4)
          ..lineTo(3.5, 12)
          ..arcToPoint(const Offset(6.1, 10.2), radius: const Radius.circular(1.6))
          ..lineTo(8, 13);
      default:
        var move = true;
        for (final pt in _lines[icon]!) {
          if (pt == null) {
            move = true;
          } else if (move) {
            p.moveTo(pt[0], pt[1]);
            move = false;
          } else {
            p.lineTo(pt[0], pt[1]);
          }
        }
    }
    canvas.drawPath(
      p,
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = stroke
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );
  }

  @override
  bool shouldRepaint(_GlyphPainter o) => o.icon != icon || o.color != color;
}

class RoundIcon extends StatelessWidget {
  const RoundIcon(this.icon, {super.key, this.size = 44, this.color = C.white, this.onTap, this.label});
  final Ico icon;
  final double size;
  final Color color;
  final VoidCallback? onTap;
  final String? label;

  @override
  Widget build(BuildContext context) {
    final dot = Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      child: Glyph(icon, size: size > 40 ? 18 : 16, color: C.on(color), stroke: 2.4),
    );
    return onTap == null ? dot : Tap(onTap: onTap, label: label, child: dot);
  }
}

/// Big pill button with a round icon at the end.
class Cta extends StatelessWidget {
  const Cta(this.text, {super.key, required this.onTap, this.color = C.white, this.icon = Ico.arrow, this.height = 64});
  final String text;
  final VoidCallback? onTap;
  final Color color;
  final Ico? icon;
  final double height;

  @override
  Widget build(BuildContext context) {
    final off = onTap == null;
    final bg = off ? C.surface : color;
    final ink = off ? const Color(0xFF6E6E6E) : C.on(color);
    final dark = C.on(color) == C.bg;
    return Tap(
      onTap: onTap,
      child: Container(
        height: height,
        padding: EdgeInsets.only(left: icon == null ? 16 : 24, right: icon == null ? 16 : 8),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(height / 2)),
        child: Row(
          mainAxisAlignment: icon == null ? MainAxisAlignment.center : MainAxisAlignment.spaceBetween,
          children: [
            Flexible(child: FittedBox(fit: BoxFit.scaleDown, child: Display(text, size: height > 60 ? 22 : 20, color: ink))),
            if (icon != null)
              Container(
                width: height - 16,
                height: height - 16,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: off ? C.line : (dark ? C.bg : C.coral), shape: BoxShape.circle),
                child: Glyph(icon!, size: icon == Ico.mic ? 22 : 16, color: off ? ink : (dark ? (color == C.coral ? C.coral : C.white) : C.bg)),
              ),
          ],
        ),
      ),
    );
  }
}

/// A small pill with a colored dot.
class Tag extends StatelessWidget {
  const Tag(this.text, {super.key, this.dot});
  final String text;
  final Color? dot;
  @override
  Widget build(BuildContext context) => Container(
    height: 28,
    padding: const EdgeInsets.symmetric(horizontal: 12),
    decoration: BoxDecoration(color: Colors.white10, borderRadius: BorderRadius.circular(14)),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (dot != null) ...[Container(width: 9, height: 9, decoration: BoxDecoration(color: dot, shape: BoxShape.circle)), const SizedBox(width: 6)],
        Mono(text, caps: false, color: C.white),
      ],
    ),
  );
}

class Bar extends StatelessWidget {
  const Bar(this.value, {super.key, this.color = C.mustard, this.track = C.line, this.height = 8});
  final double value, height;
  final Color color, track;
  @override
  Widget build(BuildContext context) => Container(
    height: height,
    clipBehavior: Clip.antiAlias,
    decoration: BoxDecoration(color: track, borderRadius: BorderRadius.circular(height / 2)),
    alignment: Alignment.centerLeft,
    child: TweenAnimationBuilder(
      tween: Tween(end: value.clamp(0.0, 1.0)),
      duration: const Duration(milliseconds: 400),
      builder: (_, v, _) => FractionallySizedBox(widthFactor: v, heightFactor: 1, child: ColoredBox(color: color)),
    ),
  );
}

class StepBar extends StatelessWidget {
  const StepBar(this.done, this.total, {super.key, this.label = true});
  final int done, total;
  final bool label;
  @override
  Widget build(BuildContext context) => Row(
    children: [
      if (label) ...[Mono('$done / $total', color: C.muted), const SizedBox(width: 12)],
      for (var i = 0; i < total; i++)
        Expanded(
          child: Container(
            height: 6,
            margin: EdgeInsets.only(left: i == 0 ? 0 : 6),
            decoration: BoxDecoration(color: i < done ? C.coral : C.surface, borderRadius: BorderRadius.circular(3)),
          ),
        ),
    ],
  );
}

class Field extends StatelessWidget {
  const Field({super.key, required this.label, required this.controller, this.hint, this.obscure = false, this.keyboard, this.autofill, this.onSubmitted, this.focus, this.onChanged, this.color = C.surface});
  final String label;
  final TextEditingController controller;
  final String? hint;
  final bool obscure;
  final TextInputType? keyboard;
  final Iterable<String>? autofill;
  final ValueChanged<String>? onSubmitted, onChanged;
  final FocusNode? focus;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
    decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(22)),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ExcludeSemantics(child: Mono(label, color: C.muted)),
        Semantics(
          label: label,
          child: TextField(
            controller: controller,
            focusNode: focus,
            obscureText: obscure,
            keyboardType: keyboard,
            autocorrect: false,
            enableSuggestions: !obscure,
            autofillHints: autofill,
            onSubmitted: onSubmitted,
            onChanged: onChanged,
            style: const TextStyle(fontSize: 16, letterSpacing: 0, color: C.white),
            decoration: InputDecoration(isDense: true, border: InputBorder.none, contentPadding: const EdgeInsets.symmetric(vertical: 8), hintText: hint, hintStyle: const TextStyle(letterSpacing: 0, color: Color(0xFF8A8A8A))),
          ),
        ),
      ],
    ),
  );
}

List<String> _toggle(List<String> value, String id, bool multi) => !multi ? [id] : (value.contains(id) ? value.where((x) => x != id).toList() : [...value, id]);

/// Tappable answers as chips. The "other" option stands out until picked.
class Chips extends StatelessWidget {
  const Chips({super.key, required this.options, required this.value, required this.onChanged, this.multi = false, this.small = false});
  final List<Choice> options;
  final List<String> value;
  final ValueChanged<List<String>> onChanged;
  final bool multi, small;

  @override
  Widget build(BuildContext context) => Wrap(
    spacing: 8,
    runSpacing: 8,
    children: [
      for (final o in options)
        Builder(
          builder: (_) {
            final on = value.contains(o.id);
            final bg = on ? C.aqua : (o.id == 'other' ? C.mustard : (small ? C.line : C.surface));
            return Tap(
              selected: on,
              onTap: () => onChanged(_toggle(value, o.id, multi)),
              child: Container(
                constraints: BoxConstraints(minHeight: small ? 36 : 44),
                padding: EdgeInsets.symmetric(horizontal: small ? 12 : 16, vertical: 6),
                decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(22)),
                child: Center(widthFactor: 1, heightFactor: 1, child: Text('${on ? '✓ ' : ''}${o.label}', style: TextStyle(fontSize: small ? 13 : 15, letterSpacing: 0, color: bg == C.aqua || bg == C.mustard ? C.bg : C.white))),
              ),
            );
          },
        ),
    ],
  );
}

/// Big answer rows with a title and a hint.
class Answers extends StatelessWidget {
  const Answers({super.key, required this.options, required this.value, required this.onChanged});
  final List<Choice> options;
  final List<String> value;
  final ValueChanged<List<String>> onChanged;

  @override
  Widget build(BuildContext context) => Gap(gap: 10, [
    for (final o in options)
      Tap(
        selected: value.contains(o.id),
        onTap: () => onChanged(_toggle(value, o.id, true)),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
          decoration: BoxDecoration(
            color: value.contains(o.id) ? C.aqua : C.surface,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: value.contains(o.id) ? C.white : C.surface, width: 3),
          ),
          child: Row(
            children: [
              Expanded(
                child: Gap(gap: 2, [
                  Display(o.label, color: value.contains(o.id) ? C.bg : C.white),
                  if (o.hint != null) Body(o.hint!, size: 13, color: value.contains(o.id) ? C.bg : C.muted),
                ]),
              ),
              if (value.contains(o.id)) const RoundIcon(Ico.check, size: 28, color: C.bg),
            ],
          ),
        ),
      ),
  ]);
}

/// Page frame: scrolls only when the content needs it, keeps [footer] (the main action) in view
/// and shows the bottom navigation when [tab] is set.
class Screen extends StatelessWidget {
  const Screen({super.key, required this.children, this.footer, this.tab, this.color = C.bg, this.title, this.right, this.onRefresh});
  final List<Widget> children;
  final Widget? footer;

  /// 0 home, 1 practice, 2 review, 3 progress; -1 shows the bar with nothing selected.
  final int? tab;
  final Color color;
  final String? title;
  final Widget? right;
  final Future<void> Function()? onRefresh;

  @override
  Widget build(BuildContext context) {
    final top = title == null ? null : Row(children: [Expanded(child: Display(title!, size: 44, header: true, maxLines: 2)), ?right]);
    Widget page = LayoutBuilder(
      builder: (_, box) => SingleChildScrollView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        physics: onRefresh == null ? null : const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(18, 12, 18, 14),
        child: ConstrainedBox(
          constraints: BoxConstraints(minHeight: box.maxHeight - 26),
          child: IntrinsicHeight(
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: _spaced([?top, ...children], 14)),
          ),
        ),
      ),
    );
    if (onRefresh != null) page = RefreshIndicator(onRefresh: onRefresh!, color: C.bg, backgroundColor: C.aqua, child: page);
    return Scaffold(
      backgroundColor: color,
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: Column(
              children: [
                Expanded(child: page),
                if (footer != null) Padding(padding: const EdgeInsets.fromLTRB(18, 0, 18, 12), child: footer),
                if (tab != null) Padding(padding: const EdgeInsets.fromLTRB(18, 0, 18, 10), child: _Nav(tab!)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Nav extends StatelessWidget {
  const _Nav(this.current);
  final int current;

  @override
  Widget build(BuildContext context) {
    final items = [(Ico.home, '/', t('Inicio', 'Home')), (Ico.talk, '/practicar', t('Practicar', 'Practice')), (Ico.review, '/repaso', t('Repaso', 'Review')), (Ico.stats, '/progreso', t('Progreso', 'Progress'))];
    return Container(
      height: 64,
      decoration: BoxDecoration(color: C.surface, borderRadius: BorderRadius.circular(24)),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceAround,
        children: [
          for (final (i, (icon, path, label)) in items.indexed)
            Tap(
              label: label,
              selected: i == current,
              onTap: () => context.go(path),
              child: Container(
                width: 56,
                height: 48,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: i == current ? C.aqua : null, borderRadius: BorderRadius.circular(16)),
                child: Glyph(icon, size: 22, stroke: 2, color: i == current ? C.bg : C.white),
              ),
            ),
        ],
      ),
    );
  }
}

/// Shown while a screen loads, and when it couldn't.
class Loading extends StatelessWidget {
  const Loading({super.key, this.tab, this.error, this.onRetry});
  final int? tab;
  final String? error;
  final VoidCallback? onRetry;
  @override
  Widget build(BuildContext context) => Screen(
    tab: tab,
    footer: error == null ? null : Cta(t('Intentar otra vez', 'Try again'), onTap: onRetry),
    children: [
      if (error != null) ErrorText(error!) else const Expanded(child: Center(child: SizedBox.square(dimension: 28, child: CircularProgressIndicator(strokeWidth: 3, color: C.aqua)))),
    ],
  );
}

String unreachable() => t('No pude hablar con el servidor. Revisa tu conexión.', "I couldn't reach the server. Check your connection.");
