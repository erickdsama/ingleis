import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../core/models.dart';
import '../ui/mascot.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

class _Mode {
  const _Mode(this.id, this.title, this.tag, this.color, this.what, this.mascot, this.mood);
  final String id, title, tag, what;
  final Color color, mascot;
  final Mood mood;
}

List<_Mode> _deck() => [
  _Mode('news', t('Noticias del día', 'News of the day'), t('Hoy', 'Today'), C.coral, t('Elige un titular de hoy sobre lo que te interesa y platícalo.', "Pick one of today's headlines on your interests and talk about it."), C.aqua, Mood.calm),
  _Mode('situation', t('Situaciones', 'Situations'), t('Trabajo', 'Work'), C.bg, t('Un momento real de tu trabajo: una junta, explicar un problema, pedir más tiempo.', 'A real moment from your work: a meeting, explaining a problem, asking for more time.'), C.coral, Mood.smile),
  _Mode('story', t('Cuenta una historia', 'Tell a story'), '4/3/2', C.aqua, t('Cuentas lo mismo tres veces, cada vez con menos tiempo. Ganas fluidez rápido.', 'You tell the same story three times, with less time each round. Fluency comes fast.'), C.periwinkle, Mood.wow),
  _Mode('free', t('Plática libre', 'Free talk'), t('3 ideas', '3 ideas'), C.white, t('Platica de lo que quieras. Te damos 3 ideas por si no sabes por dónde empezar.', "Talk about anything. You get 3 ideas in case you don't know where to start."), C.mustard, Mood.smile),
  _Mode('structures', t('Estructuras', 'Structures'), t('Para ti', 'For you'), C.mustard, t('Una plática donde vas a usar mucho la que elijas.', "A talk where you'll use the one you pick a lot."), C.coral, Mood.oh),
];

/// The three grammar skills worth drilling: the weakest you are practicing, or good starters.
List<Skill> weakest(List<Skill> all) {
  const starters = {'present_perfect', 'past_simple', 'conditionals'};
  final grammar = all.where((k) => k.kind == 'grammar').toList();
  final practicing = grammar.where((k) => k.level == 'practicing').toList()..sort((a, b) => (a.score ?? 0).compareTo(b.score ?? 0));
  return (practicing.isNotEmpty ? practicing : grammar.where((k) => starters.contains(k.key)).toList()).take(3).toList();
}

/// Practice on your own: pick the length, then a mode. The server picks the topic from your profile.
class PracticeScreen extends StatefulWidget {
  const PracticeScreen({super.key, this.mode, this.newsId});
  final String? mode, newsId;
  @override
  State<PracticeScreen> createState() => _PracticeScreenState();
}

class _PracticeScreenState extends State<PracticeScreen> {
  late String _open = _deck().any((m) => m.id == widget.mode) ? widget.mode! : 'structures';
  int _minutes = 15;
  bool _busy = false;
  String? _error;
  List<NewsItem>? _news;
  late String? _pick = widget.newsId;
  List<Skill>? _weak;
  String? _focus;

  @override
  void initState() {
    super.initState();
    _fill();
  }

  /// Loads what the open card needs.
  Future<void> _fill() async {
    final api = AppScope.read(context).api;
    if (_open == 'news' && _news == null) {
      List<NewsItem> found = [];
      try {
        found = (await api.get('/v1/news') as List).take(3).map((x) => NewsItem(x as Json)).toList();
      } on ApiError {
        // Same as an empty day.
      }
      if (!mounted) return;
      setState(() {
        _news = found;
        _pick ??= found.firstOrNull?.id;
      });
    } else if (_open == 'structures' && _weak == null) {
      List<Skill> found = [];
      try {
        found = weakest((await api.get('/v1/skills') as List).map((x) => Skill(x as Json)).toList());
      } on ApiError {
        // The server picks one.
      }
      if (!mounted) return;
      setState(() {
        _weak = found;
        _focus ??= found.firstOrNull?.key;
      });
    }
  }

  Future<void> _go(String mode) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final s = await AppScope.read(context).createSession(mode, _minutes, {if (mode == 'news' && _pick != null) 'news_id': _pick, if (mode == 'structures' && _focus != null) 'skill': _focus});
      if (mounted) context.go('/sesion/${s.id}');
    } on ApiError {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = unreachable();
        });
      }
    }
  }

  Widget _choice(String text, bool on, VoidCallback pick, {String? sub}) => Tap(
    selected: on,
    onTap: pick,
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(color: on ? C.bg : const Color(0x1A1C1C1C), borderRadius: BorderRadius.circular(18)),
      child: Gap(gap: 3, [Body(text, size: 14, bold: true, color: on ? C.white : C.bg), if (sub != null) Mono(sub, size: 10, caps: false, color: on ? C.white : C.bg)]),
    ),
  );

  List<Widget> _extra(String mode) => switch (mode) {
    'news' => [
      if (_news == null) Mono(t('Buscando titulares…', 'Finding headlines…')),
      if (_news?.isEmpty ?? false) Body(t('No encontré titulares ahora. Si empiezas, platicamos de lo que tú quieras.', "No headlines right now. If you start, we'll talk about whatever you like.")),
      for (final n in _news ?? const <NewsItem>[]) _choice(n.title, _pick == n.id, () => setState(() => _pick = n.id), sub: n.domain),
    ],
    'structures' => [
      if (_weak == null) Mono(t('Buscando tu punto débil…', 'Finding your weak spot…')),
      Wrap(spacing: 8, runSpacing: 8, children: [for (final k in _weak ?? const <Skill>[]) _choice(k.shortName, _focus == k.key, () => setState(() => _focus = k.key))]),
    ],
    _ => const [],
  };

  @override
  Widget build(BuildContext context) {
    final deck = _deck();
    return Screen(
      tab: 1,
      color: C.periwinkle,
      title: t('Practicar', 'Practice'),
      children: [
        Row(
          children: [
            for (final m in [15, 30, 45])
              Expanded(
                child: Padding(
                  padding: EdgeInsets.only(left: m == 15 ? 0 : 8),
                  child: Tap(
                    selected: _minutes == m,
                    onTap: () => setState(() => _minutes = m),
                    child: Container(
                      height: 44,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(color: _minutes == m ? C.bg : Colors.white24, borderRadius: BorderRadius.circular(22)),
                      child: Mono('$m min', caps: false, size: 13, color: C.white),
                    ),
                  ),
                ),
              ),
          ],
        ),
        if (_error != null) Body(_error!, color: C.white),
        ClipRRect(
          borderRadius: BorderRadius.circular(28),
          child: Column(children: [for (final (i, m) in deck.indexed) _card(m, i == 0 ? null : deck[i - 1].color)]),
        ),
      ],
    );
  }

  /// Cards look stacked: behind each rounded top shows the color of the card before it.
  Widget _card(_Mode m, Color? before) {
    final open = m.id == _open;
    final ink = C.on(m.color);
    final dark = ink == C.white;
    return ColoredBox(
      color: before ?? Colors.transparent,
      child: Tap(
        selected: open,
        onTap: open || _busy
            ? null
            : () {
                setState(() => _open = m.id);
                _fill();
              },
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 18),
          decoration: BoxDecoration(color: m.color, borderRadius: const BorderRadius.vertical(top: Radius.circular(28))),
          child: AnimatedSize(
            duration: const Duration(milliseconds: 300),
            curve: Curves.easeOutCubic,
            alignment: Alignment.topCenter,
            child: DefaultTextStyle.merge(
              style: TextStyle(color: ink),
              child: Gap(gap: 14, [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [Flexible(child: Display(m.title, size: open ? 40 : 28)), Mono(m.tag)],
                ),
                if (open) ...[
                  Body(m.what),
                  ..._extra(m.id),
                  Row(
                    children: [
                      Expanded(
                        child: m.id == 'situation'
                            ? Cta(t('Elegir situación', 'Pick a situation'), height: 56, onTap: () => context.go('/practicar/situaciones'))
                            : Cta(_busy ? t('Preparando…', 'Getting ready…') : '${t('Empezar', 'Start')} · $_minutes min', color: dark ? C.white : C.bg, icon: Ico.mic, height: 56, onTap: _busy ? null : () => _go(m.id)),
                      ),
                      const SizedBox(width: 12),
                      Mascot(color: m.mascot, size: 60, rotate: -6, mood: m.mood),
                    ],
                  ),
                ],
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
