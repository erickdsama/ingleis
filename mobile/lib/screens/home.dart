import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../core/models.dart';
import '../ui/mascot.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

String? _modeLabel(String mode) => switch (mode) {
  'diagnostic' => t('Para empezar', 'To start'),
  'situation' => t('Situación de trabajo', 'Work situation'),
  'structures' => t('Tu punto débil', 'Your weak spot'),
  'story' => t('Historia 4/3/2', '4/3/2 story'),
  'free' => t('Plática libre', 'Free talk'),
  'news' => t('Noticias', 'News'),
  'check' => t('Cierre de semana', 'Week wrap-up'),
  _ => null,
};

/// Days in a row with practice (today or yesterday counts as the latest) and the last 7 days.
({int days, List<bool> week}) streak(List<PracticeSession> sessions, DateTime now) {
  // Calendar days, not 24 h steps: those skip or repeat a day when the clocks change.
  DateTime day(int back) => DateTime(now.year, now.month, now.day - back);
  final days = {for (final s in sessions.where((s) => s.activeMs > 0)) DateTime(s.when.year, s.when.month, s.when.day)};
  final first = days.contains(day(0)) ? 0 : 1;
  var n = 0;
  while (days.contains(day(first + n))) {
    n++;
  }
  return (days: n, week: [for (var i = 6; i >= 0; i--) days.contains(day(i))]);
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  Today? _today;
  StudyPlan? _plan;
  NewsItem? _news;
  Setup? _setup;
  List<PracticeSession> _sessions = [];
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final api = AppScope.read(context).api;

    /// The rest of the page still works when one of these fails.
    Future<void> extra(String path, void Function(dynamic) use) async {
      try {
        final r = await api.get(path);
        if (mounted) setState(() => use(r));
      } on ApiError {
        // Left out.
      }
    }

    Future<void> today() async {
      try {
        final r = Today(await api.get('/v1/today') as Json);
        if (!mounted) return;
        setState(() {
          _today = r;
          _error = null;
        });
        // /v1/today may open the week, so the plan goes second.
        await extra('/v1/plan', (r) => _plan = StudyPlan(r as Json));
      } on ApiError {
        if (mounted) setState(() => _error = unreachable());
      }
    }

    await Future.wait([
      today(),
      AppScope.read(context).refreshProfile(),
      extra('/v1/news', (r) => _news = (r as List).isEmpty ? null : NewsItem(r.first as Json)),
      extra('/v1/sessions', (r) => _sessions = (r as List).map((x) => PracticeSession(x as Json)).toList()),
      extra('/v1/setup', (r) => _setup = Setup(r as Json)),
    ]);
  }

  Future<void> _start() async {
    final td = _today;
    if (td == null || _busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final s = await AppScope.read(context).createSession(td.mode, td.minutes, td.plan);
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

  Widget _row(String label, String title, String path, {Color color = C.surface, Color? labelColor, Ico icon = Ico.arrow}) => Bubble(
    color: color,
    onTap: () => context.go(path),
    child: Row(
      children: [
        Expanded(child: Gap(gap: 6, [Mono(label, color: labelColor), Display(title, maxLines: 2)])),
        const SizedBox(width: 10),
        RoundIcon(icon, size: 40),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final profile = AppScope.of(context).profile!;
    final td = _today;
    final st = streak(_sessions, DateTime.now());
    final paused = _sessions.where((s) => s.status == 'paused').firstOrNull;
    return Screen(
      tab: 0,
      onRefresh: _load,
      children: [
        Row(
          children: [
            Tap(
              label: t('Tu perfil', 'Your profile'),
              onTap: () => context.go('/perfil'),
              child: Container(width: 44, height: 44, alignment: Alignment.center, decoration: const BoxDecoration(color: C.mustard, shape: BoxShape.circle), child: const Mascot(color: C.mustard, size: 36)),
            ),
            const SizedBox(width: 12),
            Expanded(child: Body(t('¡Hola!', 'Hi!'), size: 16)),
            if (profile.level != null) Tag('${t('Nivel', 'Level')} ${profile.level}', dot: C.aqua),
          ],
        ),
        if (_error != null) ErrorText(_error!),
        if (_setup != null && !_setup!.voiceReady)
          Bubble(
            color: C.mustard,
            onTap: () => context.go('/perfil/llaves'),
            child: Gap(gap: 6, [
              Mono(t('Antes de hablar', 'Before you talk')),
              Display(t('Pon tus llaves de API', 'Add your API keys')),
              Body(t('Cada quien paga lo suyo. Toma 2 minutos.', 'Everyone pays their own. It takes 2 minutes.'), size: 14),
            ]),
          ),
        if (paused != null)
          _row(
            '${t('En pausa', 'Paused')} · ${(paused.activeMs / 60000).round()} ${t('de', 'of')} ${paused.plannedMinutes} min',
            paused.title ?? t('Tu sesión', 'Your session'),
            '/sesion/${paused.id}',
            labelColor: C.coral,
            icon: Ico.play,
          ),
        _TodayCard(today: td, busy: _busy, onStart: td == null || _busy ? null : _start),
        if (_plan != null && _plan!.ready) _WeekCard(_plan!),
        Pair(
          Bubble(
            color: C.mustard,
            minHeight: 120,
            onTap: () => context.go('/repaso'),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Display('${td?.reviews ?? 0}', size: 54), const RoundIcon(Ico.arrow, size: 34, color: C.bg)]),
                Display(t('Por\nrepasar', 'To\nreview'), size: 20),
              ],
            ),
          ),
          Bubble(
            color: C.aqua,
            minHeight: 120,
            onTap: () => context.go('/progreso'),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Wrap(
                  spacing: 4,
                  children: [
                    for (final on in st.week) Container(width: 14, height: 14, decoration: BoxDecoration(shape: BoxShape.circle, color: on ? C.bg : null, border: Border.all(color: C.bg, width: 2))),
                  ],
                ),
                Gap(gap: 0, [Display('${st.days}', size: 40), Display(st.days == 1 ? t('día seguido', 'day in a row') : t('días seguidos', 'days in a row'), size: 20)]),
              ],
            ),
          ),
        ),
        if (_news != null) _row('${t('Noticias del día', 'News of the day')} · ${_news!.domain}', _news!.title, '/practicar?modo=news&noticia=${_news!.id}', color: C.periwinkle),
        _row(t('Por tu cuenta · 15 a 45 min', 'On your own · 15 to 45 min'), t('Elegir otra práctica', 'Pick another practice'), '/practicar', labelColor: C.muted),
      ],
    );
  }
}

class _TodayCard extends StatelessWidget {
  const _TodayCard({required this.today, required this.busy, required this.onStart});
  final Today? today;
  final bool busy;
  final VoidCallback? onStart;

  @override
  Widget build(BuildContext context) {
    final td = today;
    final session = t('Sesión de hoy', "Today's session");
    return Bubble(
      color: C.coral,
      radius: 30,
      minHeight: 280,
      padding: const EdgeInsets.fromLTRB(20, 18, 16, 16),
      onTap: onStart,
      child: Stack(
        clipBehavior: Clip.none, // The mascot leans out to the card's edge.
        children: [
          const Positioned(right: -14, bottom: 54, child: Mascot(size: 116, rotate: -8, mood: Mood.wow)),
          ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 246),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Gap([
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [Flexible(child: Mono(td == null ? session : '${_modeLabel(td.mode) ?? session} · ${td.minutes} min')), const RoundIcon(Ico.arrow, size: 40)],
                  ),
                  Padding(padding: const EdgeInsets.only(right: 40), child: Display(td?.title ?? ' ', size: (td?.title.length ?? 0) > 28 ? 32 : 42, maxLines: 3)),
                  Padding(padding: const EdgeInsets.only(right: 112), child: Body(td?.detail ?? '', size: 14)),
                ]),
                const SizedBox(height: 14),
                IgnorePointer(child: Cta(busy ? t('Preparando…', 'Getting ready…') : '${t('Empezar', 'Start')} · ${td?.minutes ?? 15} min', color: C.bg, icon: Ico.mic, height: 56, onTap: onStart ?? () {})),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _WeekCard extends StatelessWidget {
  const _WeekCard(this.plan);
  final StudyPlan plan;

  @override
  Widget build(BuildContext context) => Bubble(
    child: Gap(gap: 12, [
      Mono('${t('Tu semana', 'Your week')} · ${plan.week} ${t('de', 'of')} ${plan.weeks}', color: C.aqua),
      Display('${t('Foco', 'Focus')}: ${plan.focus ?? t('por definir', 'to be decided')}', maxLines: 2),
      Row(
        children: [
          for (final (i, s) in plan.slots.indexed)
            Expanded(
              flex: s.mode == 'check' ? 6 : 10,
              child: Container(
                height: 10,
                margin: EdgeInsets.only(left: i == 0 ? 0 : 6),
                decoration: BoxDecoration(color: s.status == 'done' ? C.aqua : (s.status == 'next' ? C.coral : C.line), borderRadius: BorderRadius.circular(5)),
              ),
            ),
        ],
      ),
      Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [Mono('${t('Meta', 'Goal')} ${plan.startLevel} → ${plan.targetLevel}', color: C.muted), Mono('${(plan.progress * 100).round()}%', color: C.mustard)],
      ),
      Bar(plan.progress),
    ]),
  );
}
