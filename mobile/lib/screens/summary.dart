import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../core/models.dart';
import '../ui/mascot.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

String _mins(int ms) => (ms / 60000).toStringAsFixed(1).replaceFirst(RegExp(r'\.0$'), '');

/// After a session: "analyzing" while the worker runs, then how it went and what to fix.
class SummaryScreen extends StatefulWidget {
  const SummaryScreen({super.key, required this.id});
  final String id;
  @override
  State<SummaryScreen> createState() => _SummaryScreenState();
}

class _SummaryScreenState extends State<SummaryScreen> {
  PracticeSession? _s;
  Evaluation? _ev;
  String? _error;
  Timer? _poll;
  int _ticks = 0;

  String get _path => '/v1/sessions/${widget.id}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    final api = AppScope.read(context).api;
    try {
      final s = PracticeSession(await api.get(_path) as Json);
      if (!mounted) return;
      if (!s.isDone) return context.go('/sesion/${s.id}');
      setState(() => _s = s);
      await _check();
    } on ApiError {
      if (mounted) setState(() => _error = unreachable());
    }
  }

  Future<void> _check() async {
    try {
      final e = Evaluation(await AppScope.read(context).api.get('$_path/evaluation') as Json);
      if (!mounted) return;
      setState(() => _ev = e);
      if (e.status == 'queued') {
        _poll ??= Timer.periodic(const Duration(seconds: 4), (_) {
          _ticks++;
          _check();
        });
      } else {
        _poll?.cancel();
        _poll = null;
        await AppScope.read(context).refreshProfile();
      }
    } on ApiError catch (e) {
      // A session from before the evaluator existed: ask for it now.
      if (e.status == 404 && _s?.status == 'finished') await _retry();
    }
  }

  Future<void> _retry() async {
    try {
      final e = Evaluation(await AppScope.read(context).api.post('$_path/evaluate') as Json);
      if (!mounted) return;
      setState(() {
        _ev = e;
        _ticks = 0;
      });
      await _check();
    } on ApiError {
      if (mounted) setState(() => _error = unreachable());
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = _s, ev = _ev;
    if (s == null) return Loading(tab: 0, error: _error, onRetry: _load);
    if (ev == null || ev.status == 'queued') return _waiting(s);
    if (ev.status == 'failed') return _failed(ev);
    return _done(s, ev);
  }

  String _headline(PracticeSession s) {
    final share = s.talkShare;
    if (share == null) return t('Practicaste ${_mins(s.activeMs)} min', 'You practiced ${_mins(s.activeMs)} min');
    return s.mode == 'meeting' ? t('Hablaste $share% de la junta', 'You talked $share% of the meeting') : t('Hablaste $share% del tiempo', 'You talked $share% of the time');
  }

  Widget _hero(Color color, String label, String title) => Bubble(
    color: color,
    radius: 30,
    padding: const EdgeInsets.all(20),
    child: Row(children: [Expanded(child: Gap([Mono(label), Display(title, size: 30)])), const Mascot(size: 84, rotate: -8)]),
  );

  Widget _waiting(PracticeSession s) {
    final steps = [
      t('Transcribiendo tu audio', 'Transcribing your audio'),
      t('Buscando muletillas y pausas', 'Looking for filler words and pauses'),
      t('Revisando gramática y estructura', 'Checking grammar and structure'),
      t('Eligiendo tus 3 arreglos más útiles', 'Picking your 3 most useful fixes'),
      t('Actualizando tu mapa de habilidades', 'Updating your skill map'),
    ];
    // The worker doesn't report steps: the list moves on its own so the wait reads as progress.
    final step = (_ticks ~/ 3).clamp(0, steps.length - 1);
    return Screen(
      tab: 0,
      children: [
        Mono('${(s.activeMs / 60000).round().clamp(1, 999)} min · ${s.title ?? t('Sesión', 'Session')}', color: C.muted),
        Display(t('¡Buena plática!', 'Good talk!'), size: 52, header: true),
        _hero(C.coral, t('Mientras esperas', 'While you wait'), _headline(s)),
        Expanded(
          child: Bubble(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Mono(t('Analizando tu sesión · ~1 a 3 min', 'Analyzing your session · ~1 to 3 min'), color: C.muted),
                for (final (i, label) in steps.indexed)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 5),
                    child: Opacity(
                      opacity: i > step ? 0.45 : 1,
                      child: Row(
                        children: [
                          Container(
                            width: 32,
                            height: 32,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(color: i < step ? C.aqua : (i == step ? C.mustard : C.line), shape: BoxShape.circle),
                            child: i < step ? const Glyph(Ico.check, size: 14, color: C.bg, stroke: 3) : (i == step ? const Mono('…', color: C.bg) : null),
                          ),
                          const SizedBox(width: 12),
                          Expanded(child: Body(label)),
                        ],
                      ),
                    ),
                  ),
                Bar((step + 1) / steps.length),
              ],
            ),
          ),
        ),
        Mono(t('Puedes salir; queda en Progreso', "You can leave; it'll be in Progress"), color: C.muted, align: TextAlign.center),
      ],
    );
  }

  Widget _failed(Evaluation ev) {
    final noKey = ev.error == 'no_key';
    return Screen(
      tab: 0,
      title: noKey ? t('Falta una llave', 'A key is missing') : t('Ups', 'Oops'),
      footer: Gap(gap: 10, cross: CrossAxisAlignment.stretch, [
        if (noKey) Cta(t('Poner mi llave', 'Add my key'), onTap: () => context.go('/perfil/llaves')),
        Cta(t('Analizar otra vez', 'Analyze again'), color: C.coral, icon: null, onTap: _retry),
      ]),
      children: [
        Bubble(
          color: C.coral,
          radius: 30,
          padding: const EdgeInsets.all(20),
          child: Gap([
            Mono(t('Tu audio sigue guardado', 'Your audio is still saved')),
            Display(noKey ? t('Para corregirte necesito tu llave de Anthropic', 'To correct you I need your Anthropic key') : t('No se pudo analizar', "Couldn't analyze it"), size: 30),
            Body(
              noKey
                  ? t('Ponla en Tus llaves y luego toca Analizar otra vez. Cada análisis cuesta unos centavos de tu cuenta.', 'Add it in Your keys, then tap Analyze again. Each analysis costs a few cents on your account.')
                  : t('Puede ser que el servicio de audio o el evaluador no respondieron.', 'The audio service or the evaluator may not have answered.'),
            ),
          ]),
        ),
        if (_error != null) ErrorText(_error!),
      ],
    );
  }

  Widget _done(PracticeSession s, Evaluation ev) {
    final c = ev.content, d = ev.delivery, fixes = ev.corrections;
    final diagnostic = s.mode == 'diagnostic' && c != null;
    Widget stat(String label, String value, Color color) => Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Flexible(child: Body(label)), Display(value, size: 26, color: color)]);
    return Screen(
      tab: 0,
      title: t('¡Listo!', 'Done!'),
      footer: fixes.isEmpty ? null : Cta(t('Repasar mis arreglos', 'Review my fixes'), onTap: () => context.go('/repaso')),
      children: [
        _hero(C.mustard, '${s.title ?? t('Sesión', 'Session')} · ${(s.activeMs / 60000).round().clamp(1, 999)} min', diagnostic ? t('Tu nivel hoy: ${c.level}', 'Your level today: ${c.level}') : _headline(s)),
        if (ev.insufficient)
          Bubble(
            color: C.coral,
            child: Gap([
              Mono(t('Muy poquito audio', 'Very little audio')),
              Body(
                t(
                  'Hablaste ${_mins(d?.speakingMs ?? 0)} min. Para corregirte necesito al menos un minuto de tu voz. Esta vez solo te muestro tu ritmo.',
                  'You talked ${_mins(d?.speakingMs ?? 0)} min. To correct you I need at least a minute of your voice. This time I only show your pace.',
                ),
              ),
            ]),
          ),
        if (c != null) ...[
          Bubble(color: C.aqua, child: Gap([Mono(t('Lo mejor', 'The best part')), Body(c.strength, size: 16, bold: true)])),
          Bubble(color: C.coral, child: Gap([Mono(t('Para la próxima', 'For next time')), Body(c.nextSteps.firstOrNull ?? t('Sigue practicando', 'Keep practicing'), size: 16, bold: true)])),
        ],
        if (fixes.isNotEmpty)
          Bubble(
            color: C.white,
            child: Gap(gap: 10, [
              Mono(t('Tus ${fixes.length} arreglos', 'Your ${fixes.length} fixes')),
              for (final f in fixes) ...[const Divider(height: 1, color: Color(0xFFE4E4E4)), Display(f.better, size: 20)],
            ]),
          ),
        _Details(
          children: [
            if (c != null) Body(c.summary),
            if (d != null) ...[
              stat(t('Palabras por minuto', 'Words per minute'), '${d.wpm}', C.white),
              stat(t('Muletillas por minuto', 'Filler words per minute'), '${d.fillerPerMin}', C.mustard),
              stat(t('Pausas largas', 'Long pauses'), '${d.longPauses}', C.aqua),
              if (ev.accuracy != null) stat(t('Frases sin error', 'Error-free sentences'), '${(ev.accuracy! * 100).round()}%', C.coral),
            ],
            if ((c?.nextSteps.length ?? 0) > 1) ...[
              Mono(diagnostic ? t('Tus primeras metas', 'Your first goals') : t('Qué practicar', 'What to practice'), color: C.muted),
              for (final (i, n) in c!.nextSteps.indexed) Body('${i + 1}. $n'),
            ],
            if (fixes.isNotEmpty) ...[
              Mono(t('Lo que dijiste', 'What you said'), color: C.muted),
              for (final f in fixes) Body(f.said, size: 14, strike: true, color: C.muted),
            ],
            if (ev.turns.isNotEmpty) ...[
              Mono(t('Transcripción', 'Transcript'), color: C.muted),
              for (final x in ev.turns) Body('${x.isLearner ? t('Tú', 'You') : t('Compañero', 'Partner')}: ${x.text}', size: 14, color: x.isLearner ? C.white : C.aqua),
            ],
          ],
        ),
      ],
    );
  }
}

/// Closed at first, so the page answers two things: how did I do, and what do I fix.
class _Details extends StatefulWidget {
  const _Details({required this.children});
  final List<Widget> children;
  @override
  State<_Details> createState() => _DetailsState();
}

class _DetailsState extends State<_Details> {
  bool _open = false;
  @override
  Widget build(BuildContext context) => Bubble(
    child: Gap(gap: 12, cross: CrossAxisAlignment.stretch, [
      Tap(
        onTap: () => setState(() => _open = !_open),
        child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Mono(t('Detalles de la sesión', 'Session details'), color: C.white), Mono(_open ? '−' : '+', size: 18, color: C.white)]),
      ),
      if (_open) ...widget.children,
    ]),
  );
}
