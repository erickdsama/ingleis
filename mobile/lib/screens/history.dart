import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../core/models.dart';
import '../ui/mascot.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import 'room.dart' show modeName;

class HistoryScreen extends StatefulWidget {
  const HistoryScreen({super.key});
  @override
  State<HistoryScreen> createState() => _HistoryScreenState();
}

class _HistoryScreenState extends State<HistoryScreen> {
  List<PracticeSession>? _items;
  List<Skill> _skills = [];
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final api = AppScope.read(context).api;
    try {
      final items = (await api.get('/v1/sessions') as List).map((x) => PracticeSession(x as Json)).toList();
      if (!mounted) return;
      setState(() {
        _items = items;
        _error = null;
      });
      final skills = (await api.get('/v1/skills') as List).map((x) => Skill(x as Json)).where((k) => k.score != null).toList()..sort((a, b) => a.score!.compareTo(b.score!));
      if (mounted) setState(() => _skills = skills.take(3).toList());
    } on ApiError {
      if (mounted) setState(() => _error = unreachable());
    }
  }

  String? _status(String s) => switch (s) {
    'paused' => t('En pausa', 'Paused'),
    'evaluating' => t('Analizando', 'Analyzing'),
    'failed' => t('Sin analizar', 'Not analyzed'),
    'transcribing' => t('Transcribiendo', 'Transcribing'),
    'choose_speaker' => t('Sigue en la web', 'Continue on the web'),
    _ => null,
  };

  @override
  Widget build(BuildContext context) {
    final items = _items;
    if (items == null) return Loading(tab: 3, error: _error, onRetry: _load);
    final done = items.where((s) => s.isDone);
    int minutes(int Function(PracticeSession) of) => (done.fold(0, (a, s) => a + of(s)) / 60000).round();
    final level = AppScope.of(context).profile!.level;
    const dots = [C.coral, C.aqua, C.mustard, C.periwinkle];
    Widget tile(Color color, int n, String label) => Bubble(color: color, minHeight: 120, child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Display('$n', size: 54), Body(label)]));
    return Screen(
      tab: 3,
      title: t('Progreso', 'Progress'),
      right: level == null ? null : Tag('${t('Nivel', 'Level')} $level', dot: C.aqua),
      onRefresh: _load,
      children: [
        if (_error != null) ErrorText(_error!),
        Pair(
          tile(C.mustard, minutes((s) => s.activeMs), t('minutos practicados', 'minutes practiced')),
          tile(C.aqua, minutes((s) => s.userMs), t('minutos hablando tú', 'minutes of you talking')),
        ),
        if (_skills.isNotEmpty)
          Bubble(
            child: Gap(gap: 12, cross: CrossAxisAlignment.stretch, [
              Mono(t('Lo que más te cuesta', "What's hardest for you"), color: C.muted),
              for (final k in _skills)
                Gap(gap: 6, cross: CrossAxisAlignment.stretch, [
                  Row(children: [Expanded(child: Display(k.name, size: 20)), Mono('${k.score!.round()}', color: C.muted)]),
                  Bar(k.score! / 100, height: 6, color: k.score! < 50 ? C.coral : (k.score! < 75 ? C.mustard : C.aqua)),
                ]),
            ]),
          ),
        if (items.isEmpty)
          Bubble(
            color: C.periwinkle,
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [Expanded(child: Gap([Mono(t('Todavía nada', 'Nothing yet')), Display(t('Tu primera plática aparece aquí', 'Your first talk shows up here'))])), const Mascot(size: 70)],
            ),
          )
        else
          Bubble(
            child: Gap(gap: 0, cross: CrossAxisAlignment.stretch, [
              Mono(t('Tus sesiones', 'Your sessions'), color: C.muted),
              for (final (i, s) in items.indexed)
                Tap(
                  // Meetings are picked and corrected on the web for now.
                  onTap: s.mode == 'meeting' && !s.isDone ? null : () => context.go(s.isDone ? '/sesion/${s.id}/resumen' : '/sesion/${s.id}'),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Row(
                      children: [
                        Container(width: 10, height: 10, decoration: BoxDecoration(color: dots[i % dots.length], shape: BoxShape.circle)),
                        const SizedBox(width: 12),
                        Expanded(child: Gap(gap: 2, [Body(s.title ?? modeName(s.mode), bold: true), Mono(shortDate(s.when), size: 11, color: C.muted)])),
                        const SizedBox(width: 8),
                        Mono(_status(s.status) ?? '${(s.activeMs / 60000).round().clamp(1, 999)} min', size: 11),
                      ],
                    ),
                  ),
                ),
            ]),
          ),
      ],
    );
  }
}
