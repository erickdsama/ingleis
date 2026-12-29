import 'dart:async';
import 'dart:typed_data';

import 'package:audioplayers/audioplayers.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../core/api.dart';
import '../core/i18n.dart';
import '../core/models.dart';
import '../ui/mascot.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';
import '../voice/mic.dart';

String _kind(ReviewItem it) => it.skillName ?? (it.category == 'pronunciation' ? t('Pronunciación', 'Pronunciation') : it.category);

enum _Say { idle, recording, checking, error }

/// Your own mistakes as cards: say the better sentence out loud, then grade yourself. Missed cards
/// come back in minutes, the rest after 1, 3, 7, 16 and 35 days.
class ReviewScreen extends StatefulWidget {
  const ReviewScreen({super.key});
  @override
  State<ReviewScreen> createState() => _ReviewScreenState();
}

class _ReviewScreenState extends State<ReviewScreen> {
  ReviewDeck? _deck;
  List<ReviewItem> _queue = [];
  int _done = 0;
  bool _started = false, _shown = false, _busy = false;
  _Say _say = _Say.idle;
  SayResult? _result;
  Clip? _clip;
  Timer? _limit;
  String? _error;

  Api get _api => AppScope.read(context).api;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _limit?.cancel();
    _clip?.stop();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final d = ReviewDeck(await _api.get('/v1/review') as Json);
      if (!mounted) return;
      setState(() {
        _deck = d;
        _queue = d.items;
      });
    } on ApiError {
      if (mounted) setState(() => _error = unreachable());
    }
  }

  Future<void> _mic() async {
    if (_say == _Say.recording) return _submit();
    if (_say == _Say.checking) return;
    final clip = Clip();
    setState(() {
      _result = null;
      _say = _Say.recording;
      _clip = clip;
    });
    try {
      await clip.start();
      if (!mounted) {
        await clip.stop();
        return;
      }
      _limit = Timer(const Duration(seconds: 10), _submit);
    } catch (_) {
      _clip = null;
      if (mounted) setState(() => _say = _Say.error);
    }
  }

  Future<void> _submit() async {
    _limit?.cancel();
    final clip = _clip, it = _queue.firstOrNull;
    if (clip == null || it == null) return;
    _clip = null;
    setState(() => _say = _Say.checking);
    try {
      final r = SayResult(await _api.upload('POST', '/v1/review/${it.id}/say', await clip.stop(), 'audio/wav') as Json);
      if (!mounted) return;
      setState(() {
        _result = r;
        _say = _Say.idle;
      });
    } catch (_) {
      if (mounted) setState(() => _say = _Say.error);
    }
  }

  Future<void> _answer(String path, Json body) async {
    final it = _queue.first;
    _limit?.cancel();
    final clip = _clip;
    _clip = null;
    setState(() {
      _busy = true;
      _error = null;
    });
    await clip?.stop();
    try {
      await _api.post('/v1/review/${it.id}$path', body);
      if (!mounted) return;
      setState(() {
        _queue = _queue.sublist(1);
        _done++;
        _shown = false;
        _result = null;
        _say = _Say.idle;
      });
    } on ApiError {
      if (mounted) setState(() => _error = t('No se guardó. Intenta otra vez.', "It wasn't saved. Try again."));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _flag() async {
    final reason = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: C.surface,
      builder: (sheet) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(18, 20, 18, 18),
          child: Gap(gap: 10, cross: CrossAxisAlignment.stretch, [
            Display(t('¿Qué está mal con este arreglo?', "What's wrong with this fix?"), size: 28, color: C.white),
            Body(t('Los arreglos marcados salen del repaso y ya no cuentan en tu contra.', 'Flagged fixes leave the review and no longer count against you.'), size: 14, color: C.muted),
            for (final (id, label) in [
              ('not_an_error', t('Lo que dije ya estaba bien', 'What I said was already right')),
              ('unnatural', t('La versión nueva suena rara', 'The new version sounds odd')),
              ('misheard', t('Me escuchó mal', 'It misheard me')),
            ])
              Bubble(color: C.bg, radius: 16, onTap: () => Navigator.pop(sheet, id), child: Body(label)),
          ]),
        ),
      ),
    );
    if (reason != null && mounted) await _answer('/flag', {'reason': reason});
  }

  @override
  Widget build(BuildContext context) {
    final d = _deck;
    if (d == null) return Loading(tab: 2, error: _error, onRetry: _load);
    if (_queue.isEmpty) return _empty(d);
    return _started ? _card(_queue.first) : _list();
  }

  Widget _empty(ReviewDeck d) => Screen(
    tab: 2,
    title: t('Repaso', 'Review'),
    children: [
      Expanded(
        child: Bubble(
          color: C.aqua,
          radius: 30,
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Mono(_done > 0 ? t('Listo · $_done repasados', 'Done · $_done reviewed') : (d.active > 0 ? t('Nada pendiente hoy', 'Nothing due today') : t('Todavía nada', 'Nothing yet'))),
              Display(_done > 0 ? t('¡Repaso hecho!', 'Review done!') : (d.active > 0 ? t('Vas al día', 'All caught up') : t('Aquí van tus correcciones', 'Your fixes go here')), size: 46),
              Body(
                d.active > 0 || _done > 0
                    ? t('Tus arreglos vuelven a salir justo antes de que se te olviden. Ya dominas ${d.mastered}.', "Your fixes come back right before you'd forget them. You've mastered ${d.mastered}.")
                    : t('Después de cada plática salen tus 3 arreglos más útiles: lo que dijiste, cómo suena mejor y por qué.', 'After each talk you get your 3 most useful fixes: what you said, what sounds better and why.'),
              ),
              const Align(alignment: Alignment.bottomRight, child: Mascot(color: C.periwinkle, size: 110, rotate: -6)),
            ],
          ),
        ),
      ),
    ],
  );

  Widget _list() {
    const colors = [C.aqua, C.mustard, C.periwinkle];
    return Screen(
      tab: 2,
      title: t('Para hoy', 'For today'),
      footer: Cta(t('Empezar repaso', 'Start review'), onTap: () => setState(() => _started = true)),
      children: [
        Bubble(
          color: C.coral,
          radius: 30,
          padding: const EdgeInsets.all(20),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                child: Gap(gap: 4, [
                  Display('${_queue.length}', size: 54),
                  Display('${_queue.length == 1 ? t('arreglo', 'fix') : t('arreglos', 'fixes')} · ${t('unos', 'about')} ${(_queue.length * 0.6).round().clamp(1, 99)} min'),
                ]),
              ),
              const Mascot(color: C.mustard, size: 78, rotate: -6),
            ],
          ),
        ),
        Body(t('Cada arreglo vuelve a salir después de 1, 3, 7, 16 y 35 días mientras te salga bien.', 'Each fix comes back after 1, 3, 7, 16 and 35 days as long as you get it right.'), size: 14, color: C.muted),
        for (final (i, q) in _queue.take(5).indexed)
          Bubble(
            color: i < 3 ? colors[i] : C.surface,
            radius: 22,
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
            child: Row(
              children: [
                Expanded(child: Gap(gap: 2, [Display(q.better, size: 19, maxLines: 1), Mono(_kind(q), size: 10.5, maxLines: 1)])),
                const SizedBox(width: 8),
                Mono(q.step == 0 ? t('Nuevo', 'New') : '${t('Día', 'Day')} ${const [1, 3, 7, 16, 35][q.step.clamp(1, 5) - 1]}', size: 11),
              ],
            ),
          ),
        if (_queue.length > 5) Mono(t('y ${_queue.length - 5} más', 'and ${_queue.length - 5} more'), color: C.muted),
      ],
    );
  }

  Widget _card(ReviewItem it) {
    final r = _result;
    final missed = r != null && !r.ok;
    final total = _done + _queue.length;
    final sayLabel = switch (_say) {
      _Say.recording => t('Escuchando… toca al acabar', 'Listening… tap when done'),
      _Say.checking => t('Revisando…', 'Checking…'),
      _Say.error => t('No pude escucharte. Otra vez', "I couldn't hear you. Again"),
      _Say.idle => r != null ? t('Decirlo otra vez', 'Say it again') : t('Dilo en voz alta', 'Say it out loud'),
    };
    return Screen(
      tab: 2,
      title: t('Repaso', 'Review'),
      right: Mono('${_done + 1} / $total', color: C.muted),
      footer: _shown
          ? Row(
              spacing: 10,
              children: [
                Expanded(child: Cta(t('Otra vez', 'Again'), color: missed ? C.white : C.surface, icon: null, height: 56, onTap: _busy ? null : () => _answer('', {'result': 'again'}))),
                Expanded(child: Cta(t('Me salió', 'Got it'), color: missed ? C.surface : C.white, icon: Ico.check, height: 56, onTap: _busy ? null : () => _answer('', {'result': 'good'}))),
              ],
            )
          : Cta(t('Ver la respuesta', 'See the answer'), onTap: () => setState(() => _shown = true)),
      children: [
        StepBar(_done + 1, total, label: false),
        Expanded(
          child: Bubble(
            color: C.aqua,
            radius: 30,
            minHeight: 320,
            padding: const EdgeInsets.all(20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: 14,
              children: [
                Mono('${_done + 1} · ${_kind(it)}'),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  decoration: BoxDecoration(color: const Color(0x141C1C1C), borderRadius: BorderRadius.circular(20)),
                  child: Row(
                    children: [
                      if (it.hasAudio) ...[_PlayOwn(key: ValueKey(it.id), id: it.id), const SizedBox(width: 12)],
                      Expanded(
                        child: it.category == 'pronunciation'
                            ? Gap(gap: 2, [Mono(t('No se entendió', 'Not clear'), size: 11), Body(it.said, bold: true)])
                            : Gap(gap: 2, [Mono(t('Dijiste', 'You said'), size: 11), Body(it.said, strike: true, color: const Color(0xB31C1C1C))]),
                      ),
                    ],
                  ),
                ),
                Mono(t('Mejor', 'Better')),
                if (!_shown)
                  Expanded(
                    child: Tap(
                      onTap: () => setState(() => _shown = true),
                      child: Container(
                        constraints: const BoxConstraints(minHeight: 110),
                        alignment: Alignment.center,
                        padding: const EdgeInsets.all(16),
                        decoration: BoxDecoration(border: Border.all(color: const Color(0x591C1C1C), width: 2), borderRadius: BorderRadius.circular(22)),
                        child: Gap(cross: CrossAxisAlignment.center, [
                          Body(t('Dilo tú primero, en voz alta, como lo dirías bien.', "Say it first, out loud, the way you'd say it right."), align: TextAlign.center),
                          Body(t('Toca para ver la respuesta', 'Tap to see the answer'), bold: true, align: TextAlign.center),
                        ]),
                      ),
                    ),
                  )
                else ...[
                  if (r == null)
                    Display(it.better, size: 36)
                  else
                    Text.rich(
                      TextSpan(
                        children: [
                          for (final w in r.words)
                            TextSpan(text: '${w.w.toUpperCase()} ', style: w.hit ? null : const TextStyle(color: Color(0xFFB53A2E), decoration: TextDecoration.underline, decorationStyle: TextDecorationStyle.wavy)),
                        ],
                      ),
                      style: displayStyle(36, color: C.bg),
                    ),
                  if (r == null)
                    Body(it.why)
                  else ...[
                    Body(
                      r.ok ? t('¡Así se dice!', "That's how you say it!") : (r.words.any((w) => w.fix && !w.hit) ? t('Casi. Fíjate en lo que está en rojo.', 'Almost. Look at the part in red.') : t('Casi. Inténtalo otra vez.', 'Almost. Try again.')),
                      bold: true,
                    ),
                    Body('${t('Te escuché', 'I heard')}: “${r.heard.isEmpty ? '…' : r.heard}”', size: 14),
                  ],
                  Row(
                    children: [
                      Flexible(
                        child: Tap(
                          onTap: _busy || _say == _Say.checking ? null : _mic,
                          child: Container(
                            padding: const EdgeInsets.fromLTRB(6, 6, 18, 6),
                            decoration: BoxDecoration(color: C.bg, borderRadius: BorderRadius.circular(30)),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                RoundIcon(Ico.mic, size: 40, color: _say == _Say.recording ? C.mustard : C.coral),
                                const SizedBox(width: 12),
                                Flexible(child: Body(sayLabel, bold: true, color: C.white)),
                              ],
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      const Mascot(color: C.periwinkle, size: 54, rotate: -8),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ),
        if (_error != null) ErrorText(_error!),
        TextButton(
          onPressed: _busy ? null : _flag,
          child: Mono(t('¿Esto no era un error? Quítalo', "Wasn't this a mistake? Remove it"), caps: false, size: 13, color: C.muted),
        ),
      ],
    );
  }
}

/// Plays the learner's own recording of that moment (cut by the server around the correction).
class _PlayOwn extends StatefulWidget {
  const _PlayOwn({super.key, required this.id});
  final String id;
  @override
  State<_PlayOwn> createState() => _PlayOwnState();
}

class _PlayOwnState extends State<_PlayOwn> {
  AudioPlayer? _player;
  Uint8List? _wav;
  bool _playing = false, _failed = false, _loading = false;

  @override
  void dispose() {
    _player?.dispose();
    super.dispose();
  }

  Future<void> _toggle() async {
    if (_playing) {
      await _player?.stop();
      if (mounted) setState(() => _playing = false);
      return;
    }
    setState(() => _loading = true);
    try {
      _wav ??= Uint8List.fromList(await AppScope.read(context).api.download('/v1/review/${widget.id}/audio'));
      if (!mounted) return;
      if (_player == null) {
        _player = AudioPlayer();
        _player!.onPlayerComplete.listen((_) {
          if (mounted) setState(() => _playing = false);
        });
      }
      await _player!.play(BytesSource(_wav!, mimeType: 'audio/wav'));
      if (mounted) setState(() => _playing = true);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) => Opacity(
    opacity: _failed || _loading ? 0.4 : 1,
    child: RoundIcon(_playing ? Ico.pause : Ico.play, size: 40, color: C.bg, label: _failed ? t('Audio no disponible', 'Audio not available') : t('Oír lo que dijiste', 'Hear what you said'), onTap: _failed || _loading ? () {} : _toggle),
  );
}
