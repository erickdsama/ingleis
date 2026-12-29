import 'package:flutter/foundation.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../core/models.dart';
import '../ui/mascot.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import '../voice/session_engine.dart';

String modeName(String mode) => switch (mode) {
  'diagnostic' => t('Diagnóstico', 'Diagnostic'),
  'situation' => t('Situación', 'Situation'),
  'structures' => t('Estructuras', 'Structures'),
  'story' => t('Historia 4/3/2', '4/3/2 story'),
  'free' => t('Plática libre', 'Free talk'),
  'news' => t('Noticias', 'News'),
  'check' => t('Chequeo de la semana', 'Weekly check'),
  'meeting' => t('Junta real', 'Real meeting'),
  'today' => t('Sesión de hoy', "Today's session"),
  _ => mode,
};

String clockText(num ms) {
  final s = (ms / 1000).ceil().clamp(0, 5999);
  return '${(s ~/ 60).toString().padLeft(2, '0')}:${(s % 60).toString().padLeft(2, '0')}';
}

String _errorText(String code) => switch (code) {
  'mic_denied' => t('Sin permiso de micrófono. Actívalo en los ajustes del teléfono.', 'No microphone permission. Turn it on in the phone settings.'),
  'connect_failed' => t('No se pudo conectar con la voz. Revisa tus llaves en Perfil e intenta otra vez.', "Couldn't connect the voice. Check your keys in Profile and try again."),
  'session_open_elsewhere' => t('Esta sesión está abierta en otro dispositivo.', 'This session is open on another device.'),
  'voice_unsupported' => t('Tu servidor usa una voz que la app todavía no reproduce (Gemini o la voz local). Por ahora practica esta sesión en el navegador.', "Your server uses a voice the app can't play yet (Gemini or the local voice). For now, do this session in the browser."),
  'voice_unavailable' => t('El proveedor de voz no respondió. Intenta en un momento.', "The voice provider didn't answer. Try again in a moment."),
  'voice_rate_limited' => t('El proveedor de voz está saturado. Intenta en un momento.', 'The voice provider is busy. Try again in a moment.'),
  'network' => unreachable(),
  _ => t('Algo falló ($code).', 'Something failed ($code).'),
};

class RoomScreen extends StatefulWidget {
  const RoomScreen({super.key, required this.id, this.engineFor});
  final String id;

  /// Tests replace the microphone and the provider here.
  final SessionEngine Function(PracticeSession s)? engineFor;
  @override
  State<RoomScreen> createState() => _RoomScreenState();
}

class _RoomScreenState extends State<RoomScreen> with WidgetsBindingObserver {
  SessionEngine? _engine;
  String? _error;
  bool _captions = false, _awake = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    final app = AppScope.read(context);
    try {
      final s = PracticeSession(await app.api.get('/v1/sessions/${widget.id}') as Json);
      if (!mounted) return;
      if (s.isDone) return context.go('/sesion/${s.id}/resumen');
      setState(() => _engine = (widget.engineFor?.call(s) ?? SessionEngine(app.api, app.clientId, s))..addListener(_changed));
    } on ApiError catch (e) {
      if (mounted) setState(() => _error = e.status == 404 ? t('No encontré esta sesión.', "I couldn't find this session.") : unreachable());
    }
  }

  void _changed() {
    final e = _engine!;
    if (e.phase == Phase.finished) return context.go('/sesion/${e.session.id}/resumen');
    _keepAwake(e.phase == Phase.live || e.phase == Phase.connecting);
    setState(() {});
  }

  Future<void> _keepAwake(bool on) async {
    if (_awake == on) return;
    _awake = on;
    try {
      await WakelockPlus.toggle(enable: on);
    } catch (_) {
      // Only a comfort: the talk goes on.
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Android mutes the microphone of an app in the background, so the talk pauses. iOS keeps an
    // app with live audio running (UIBackgroundModes), so there you can lock the screen.
    if (state == AppLifecycleState.paused && defaultTargetPlatform == TargetPlatform.android) _engine?.pause('hidden');
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _engine?.removeListener(_changed);
    _engine?.dispose();
    _keepAwake(false);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final e = _engine;
    if (e == null) return Loading(tab: 1, error: _error, onRetry: _load);
    final dropped = e.phase == Phase.paused && (e.pauseReason == 'network' || e.pauseReason == 'device');
    final before = e.phase == Phase.idle || e.phase == Phase.paused || e.phase == Phase.error;
    return before && !dropped ? _Before(e) : _Live(e, dropped: dropped, captions: _captions, onCaptions: () => setState(() => _captions = !_captions));
  }
}

/// Before starting, or paused.
class _Before extends StatelessWidget {
  const _Before(this.e);
  final SessionEngine e;

  @override
  Widget build(BuildContext context) {
    final s = e.session;
    final paused = e.phase == Phase.paused || (e.phase == Phase.error && s.activeMs > 0);
    final elsewhere = e.error == 'session_open_elsewhere';
    final news = s.mode == 'news' ? s.plan['headline'] as String? : null;
    final url = Uri.tryParse(s.plan['url'] as String? ?? '');
    final brief = '${s.plan['scenario'] ?? s.plan['structure_prompt'] ?? s.plan['topic'] ?? s.plan['topics'] ?? ''}';
    return Screen(
      tab: 1,
      footer: Gap(gap: 10, cross: CrossAxisAlignment.stretch, [
        Cta(
          paused ? t('Seguir hablando', 'Keep talking') : (elsewhere ? t('Abrirla aquí', 'Open it here') : t('Empezar a hablar', 'Start talking')),
          color: C.coral,
          icon: Ico.mic,
          onTap: () => e.start(takeOver: elsewhere),
        ),
        if (paused) Cta(t('Terminar aquí', 'End here'), color: C.surface, icon: null, height: 56, onTap: e.finish),
      ]),
      children: [
        Mono(paused ? t('En pausa · quedan ${clockText(e.remainingMs)}', 'Paused · ${clockText(e.remainingMs)} left') : '${modeName(s.mode)} · ${s.plannedMinutes} min', color: C.muted),
        if (s.mode == 'diagnostic' && !paused) ...[
          Display(t('Hablemos 5 minutos', "Let's talk for 5 minutes"), size: 52, header: true),
          Body(t('Sin examen ni calificación. Solo una plática para saber cómo hablas hoy.', 'No test, no grade. Just a talk to see how you speak today.'), size: 14, color: C.muted),
          for (final (i, (text, color)) in [
            (t('Cuéntame de tu trabajo', 'Tell me about your work'), C.aqua),
            (t('Un problema que resolviste', 'A problem you solved'), C.mustard),
            (t('Tus planes para el próximo año', 'Your plans for next year'), C.periwinkle),
          ].indexed)
            Bubble(color: color, child: Row(children: [Mono('0${i + 1}'), const SizedBox(width: 14), Expanded(child: Display(text))])),
        ] else ...[
          Display(news != null ? t('Noticias del día', 'News of the day') : (s.title ?? t('Práctica', 'Practice')), size: 44, header: true),
          if (news != null || brief.isNotEmpty)
            Bubble(
              color: C.coral,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Expanded(
                    child: Gap([
                      Mono(news != null ? t('El titular', 'The headline') : (paused ? t('Donde se quedaron', 'Where you left off') : t('De qué va', "What it's about"))),
                      if (news != null) Display(news) else Body(brief),
                      if (news != null && url != null && url.isScheme('https'))
                        Tap(onTap: () => launchUrl(url, mode: LaunchMode.externalApplication), child: Mono('${t('Leer en', 'Read on')} ${s.plan['domain'] ?? url.host} ↗')),
                    ]),
                  ),
                  const SizedBox(width: 8),
                  Mascot(size: 72, rotate: -8, mood: news != null ? Mood.wow : Mood.smile),
                ],
              ),
            ),
          Bubble(
            color: C.periwinkle,
            child: Gap([
              const Mono('Tip'),
              Body(t('Habla tú la mayor parte del tiempo. Si necesitas pensar, mantén presionado el botón amarillo y no te quita la palabra.', "You do most of the talking. If you need to think, hold the yellow button and your partner won't take your turn.")),
            ]),
          ),
        ],
        if (e.error == 'keys_needed')
          Bubble(
            color: C.mustard,
            onTap: () => context.go('/perfil/llaves'),
            child: Gap(gap: 6, [Mono(t('Falta tu llave', 'Your key is missing')), Body(t('Para hablar necesitas tu propia llave de OpenAI. Toca aquí para ponerla.', 'To talk you need your own OpenAI key. Tap here to add it.'))]),
          )
        else if (e.error != null)
          ErrorText(_errorText(e.error!)),
      ],
    );
  }
}

class _Live extends StatelessWidget {
  const _Live(this.e, {required this.dropped, required this.captions, required this.onCaptions});
  final SessionEngine e;
  final bool dropped, captions;
  final VoidCallback onCaptions;

  @override
  Widget build(BuildContext context) {
    final s = e.session;
    final connecting = e.phase == Phase.connecting, live = e.phase == Phase.live;
    final total = e.userMs + e.tutorMs;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(18, 12, 18, 14),
              child: Column(
                spacing: 12,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: Gap(gap: 4, [
                          Mono('${modeName(s.mode)} · ${t('quedan ${clockText(e.remainingMs)}', '${clockText(e.remainingMs)} left')}', color: C.muted),
                          Display(s.title ?? t('Práctica', 'Practice'), size: 28, maxLines: 2),
                        ]),
                      ),
                      const SizedBox(width: 10),
                      Tag(connecting ? t('Conectando', 'Connecting') : (dropped ? t('Sin conexión', 'Offline') : (live ? t('En vivo', 'Live') : '…')), dot: connecting ? C.mustard : (live || dropped ? C.coral : C.muted)),
                    ],
                  ),
                  Expanded(child: _Stage(e, dropped: dropped)),
                  if (captions && live) _captionsBox(),
                  if (connecting) ...[
                    Bubble(color: C.periwinkle, child: Gap([const Mono('Tip'), Body(t('¿Te atoras? Di "How do you say…?" y sigue adelante.', 'Stuck? Say "How do you say…?" and keep going.'))])),
                    Cta(t('Cancelar', 'Cancel'), color: C.surface, icon: null, height: 56, onTap: () => context.go('/')),
                  ] else if (dropped) ...[
                    Cta(t('Reconectar', 'Reconnect'), color: C.coral, icon: Ico.mic, onTap: e.start),
                    Cta(t('Terminar aquí', 'End here'), color: C.surface, icon: null, height: 56, onTap: e.finish),
                  ] else ...[
                    if (s.mode == 'story')
                      _Rounds(s.plannedMinutes * 60000 - e.remainingMs)
                    else
                      Bubble(
                        radius: 22,
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                        child: Gap([
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Mono('${t('Tú', 'You')} ${clockText(e.userMs)}', color: C.coral),
                              Mono('${t('Meta', 'Goal')} 65%', color: C.muted),
                              Mono('${t('Compañero', 'Partner')} ${clockText(e.tutorMs)}', color: C.aqua),
                            ],
                          ),
                          Bar(total == 0 ? 0.5 : e.userMs / total, color: C.coral, track: C.aqua),
                        ]),
                      ),
                    _HoldButton(e),
                    Row(
                      spacing: 10,
                      children: [
                        Expanded(
                          child: Tap(
                            selected: captions,
                            onTap: onCaptions,
                            child: Container(
                              height: 56,
                              alignment: Alignment.center,
                              decoration: BoxDecoration(color: captions ? C.white : C.surface, borderRadius: BorderRadius.circular(28)),
                              child: Mono(t('Subtítulos', 'Captions'), caps: false, size: 13, color: captions ? C.bg : C.white),
                            ),
                          ),
                        ),
                        RoundIcon(Ico.pause, size: 56, color: C.surface, label: t('Pausa', 'Pause'), onTap: live ? e.pause : null),
                        Expanded(child: Cta(live ? t('Terminar', 'End') : '…', color: C.coral, icon: null, height: 56, onTap: live ? e.finish : null)),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _captionsBox() {
    final last = e.lines.skip(e.lines.length > 2 ? e.lines.length - 2 : 0);
    return Container(
      width: double.infinity,
      constraints: const BoxConstraints(maxHeight: 130),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      decoration: BoxDecoration(border: Border.all(color: C.surface, width: 1.5), borderRadius: BorderRadius.circular(22)),
      child: SingleChildScrollView(
        reverse: true, // Follows the newest words.
        child: Gap(gap: 6, [if (last.isEmpty) const Body('…', color: C.muted), for (final l in last) Body(l.text, color: l.who == 'tutor' ? C.white : C.aqua)]),
      ),
    );
  }
}

/// The partner: the inner circle grows with whoever is talking.
class _Stage extends StatelessWidget {
  const _Stage(this.e, {required this.dropped});
  final SessionEngine e;
  final bool dropped;

  @override
  Widget build(BuildContext context) {
    final live = e.phase == Phase.live, connecting = e.phase == Phase.connecting;
    final tutor = e.speaker == 'tutor';
    final (title, sub) = connecting
        ? (t('Llamando a tu compañero…', 'Calling your partner…'), '')
        : dropped
        ? (t('Se cortó la conexión', 'The connection dropped'), t('Lo que dijiste hasta aquí está guardado', 'What you said so far is saved'))
        : !live
        ? (t('Guardando tu sesión…', 'Saving your session…'), '')
        : e.holding
        ? (t('Pensando…', 'Thinking…'), t('No te va a interrumpir mientras lo mantengas', "It won't interrupt you while you hold it"))
        : tutor
        ? (t('Tu compañero está hablando', 'Your partner is talking'), t('Mantén el botón amarillo para responder después', 'Hold the yellow button to answer after'))
        : (t('Te está escuchando', "It's listening to you"), t('Tómate tu tiempo. Sigue hablando.', 'Take your time. Keep talking.'));
    final inner = !live ? const Color(0xFF46504F) : (e.holding ? C.mustard : (e.speaker == 'user' ? C.coral : C.aqua));
    Widget ring(double size, Color color, double grow) => AnimatedScale(
      scale: live ? 1 + e.level * grow : 1,
      duration: const Duration(milliseconds: 90),
      child: AnimatedContainer(duration: const Duration(milliseconds: 200), width: size, height: size, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
    );
    return AnimatedContainer(
      duration: const Duration(milliseconds: 300),
      width: double.infinity,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(color: live ? C.periwinkle : C.surface, borderRadius: BorderRadius.circular(32)),
      child: Stack(
        children: [
          Positioned.fill(
            bottom: 40,
            // Shrinks on short screens so the words below stay clear.
            child: LayoutBuilder(
              builder: (_, box) => OverflowBox(
                maxWidth: 420,
                maxHeight: 420,
                child: Transform.scale(
                  scale: (box.maxHeight / 280).clamp(0.45, 1.0),
                  child: Stack(
                    alignment: Alignment.center,
                    children: [
                      ring(330, Colors.white.withValues(alpha: 0.08), 0.12),
                      ring(250, Colors.white.withValues(alpha: 0.12), 0.18),
                      ring(176, inner, 0.25),
                      Mascot(size: 130, dim: dropped, mood: e.holding ? Mood.calm : (tutor ? Mood.wow : (dropped ? Mood.oh : Mood.smile))),
                    ],
                  ),
                ),
              ),
            ),
          ),
          Positioned(
            left: 12,
            right: 12,
            bottom: 14,
            child: Semantics(
              liveRegion: true,
              child: Gap(gap: 4, cross: CrossAxisAlignment.center, [Mono(title, color: C.white, align: TextAlign.center), if (sub.isNotEmpty) Body(sub, size: 13, color: C.white, align: TextAlign.center)]),
            ),
          ),
        ],
      ),
    );
  }
}

class _HoldButton extends StatelessWidget {
  const _HoldButton(this.e);
  final SessionEngine e;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    // A screen reader can't hold a finger down: there a double tap switches it on and off.
    onTap: () => e.hold(!e.holding),
    child: Listener(
      onPointerDown: (_) => e.hold(true),
      onPointerUp: (_) => e.hold(false),
      onPointerCancel: (_) => e.hold(false),
      child: Opacity(
        opacity: e.phase == Phase.live ? 1 : 0.5,
        child: Container(
          height: 80,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          decoration: BoxDecoration(color: e.holding ? C.white : C.mustard, borderRadius: BorderRadius.circular(28)),
          child: Row(
            children: [
              Container(width: 52, height: 52, alignment: Alignment.center, decoration: const BoxDecoration(color: C.bg, shape: BoxShape.circle), child: const Glyph(Ico.hand, size: 24, color: C.mustard, stroke: 2)),
              const SizedBox(width: 14),
              Expanded(
                child: Gap(gap: 2, [
                  Display(e.holding ? t('Suelta para seguir', 'Let go to go on') : t('Mantén para pensar', 'Hold to think'), size: 24, color: C.bg, maxLines: 1),
                  Body(t('Tu compañero espera mientras lo mantienes', 'Your partner waits while you hold it'), size: 12.5, color: C.bg),
                ]),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

/// 4/3/2: the same story with less time each round. The partner paces the rounds out loud; these
/// windows (a minute of warm-up, then 4, 3 and 2 minutes) only guide the eye.
class _Rounds extends StatelessWidget {
  const _Rounds(this.elapsedMs);
  final int elapsedMs;
  static const _ends = [300000, 510000, 660000], _lengths = [240000, 180000, 120000];

  @override
  Widget build(BuildContext context) {
    final at = _ends.indexWhere((x) => elapsedMs < x);
    final now = at < 0 ? _ends.length : at;
    return Row(
      spacing: 8,
      children: [
        for (var i = 0; i < 3; i++)
          Expanded(
            child: Container(
              padding: const EdgeInsets.symmetric(vertical: 8),
              decoration: BoxDecoration(color: i < now ? C.aqua : (i == now ? C.coral : C.surface), borderRadius: BorderRadius.circular(18)),
              child: Builder(
                builder: (_) {
                  final ink = i <= now ? C.bg : C.white;
                  final left = i == now ? (_ends[i] - elapsedMs).clamp(0, _lengths[i]) : _lengths[i];
                  return Column(
                    children: [
                      Mono('${t('Ronda', 'Round')} ${i + 1}', size: 10, color: ink),
                      Display(clockText(left).substring(1), size: 28, color: ink),
                      Mono(i < now ? t('Lista', 'Done') : (i == now ? t('Ahora', 'Now') : t('Sigue', 'Next')), size: 10, color: ink),
                    ],
                  );
                },
              ),
            ),
          ),
      ],
    );
  }
}
