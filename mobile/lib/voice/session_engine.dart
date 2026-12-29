import 'dart:async';
import 'dart:math';
import 'dart:typed_data';

import 'package:clock/clock.dart';
import 'package:flutter/foundation.dart';

import '../core/api.dart';
import '../core/models.dart';
import 'mic.dart';
import 'provider.dart';
import 'recorder.dart';
import 'wav.dart';

enum Phase { idle, connecting, live, paused, finishing, finished, error }

class Line {
  Line(this.who, this.text, this.startMs);
  final String who;
  String text;
  final int startMs;
}

typedef OpenMic = Future<Mic> Function({required bool webrtc});
typedef MakeProvider = VoiceProvider Function(VoiceCredential c, Mic mic, VoiceHooks hooks, Future<String> Function(String sdp) relay);

/// Runs one practice session: microphone, provider, recording and upload, heartbeats, time limit,
/// pause and resume. The API owns the session state; this mirrors it (as the web's
/// `sessionEngine.ts` does, with the same thresholds so both measure talk time alike).
class SessionEngine extends ChangeNotifier {
  SessionEngine(this._api, this._clientId, this.session, {this.openMicrophone = openMic, this.makeProvider = createProvider})
    : phase = session.status == 'paused' ? Phase.paused : Phase.idle,
      remainingMs = max(0, session.plannedMinutes * 60000 - session.activeMs);

  static const _tickMs = 40;
  static const _heartbeat = Duration(seconds: 15);
  static const _silencePauseMs = 120000;
  static const _micOn = 0.02, _micOnOverTutor = 0.06, _tutorOnLevel = 0.01;
  static const _userOffMs = 300, _tutorOffMs = 450;

  final Api _api;
  final String _clientId;
  final OpenMic openMicrophone;
  final MakeProvider makeProvider;
  PracticeSession session;

  Phase phase;
  int remainingMs;
  double userMs = 0, tutorMs = 0;
  bool holding = false;
  String? error, pauseReason;
  final lines = <Line>[];

  /// Who is talking now ('user', 'tutor' or null) and how loud, for the animation.
  String? get speaker => _tutorOn ? 'tutor' : (_userOn ? 'user' : null);
  double level = 0;

  Mic? _mic;
  VoiceProvider? _provider;
  ChunkRecorder? _recorder;
  StreamSubscription<Int16List>? _pcm;
  final _timers = <Timer>[];
  final _pending = <Json>[];
  double _micLevel = 0;
  bool _userOn = false, _tutorOn = false, _wrapped = false, _disposed = false;
  int? _userOffSince, _tutorOffSince;
  int? _connectedAt;
  int _segmentStartMs = 0, _remainingAtConnect = 0, _last = 0, _lastActivity = 0;

  int get _now => clock.now().millisecondsSinceEpoch;
  int get _sessionMs => _segmentStartMs + (_connectedAt == null ? 0 : _now - _connectedAt!);

  void _set(void Function() change) {
    change();
    if (!_disposed) notifyListeners();
  }

  Future<Json> _post(String path, [Json body = const {}]) async => (await _api.post('/v1/sessions/${session.id}/$path', {'client_id': _clientId, ...body}) as Json?) ?? {};

  void _event(String type, [Json payload = const {}]) => _pending.add({'type': type, 't_ms': _sessionMs, 'payload': payload});

  Future<void> _flush() async {
    if (_pending.isEmpty) return;
    final events = List.of(_pending);
    _pending.clear();
    try {
      await _post('events', {'events': events});
    } on ApiError catch (e) {
      if (e.status == 0 || e.status >= 500) _pending.insertAll(0, events);
    }
  }

  Future<void> start({bool takeOver = false}) async {
    if (phase == Phase.connecting || phase == Phase.live) return;
    _set(() {
      phase = Phase.connecting;
      error = pauseReason = null;
    });
    final Json out;
    try {
      out = await _post('start', {'take_over': takeOver});
    } on ApiError catch (e) {
      return _fail(e.code);
    }
    session = PracticeSession(out['session'] as Json);
    final cred = VoiceCredential(out['credential'] as Json);
    _segmentStartMs = session.activeMs;
    _remainingAtConnect = (out['remaining_ms'] as num).round();
    if (!supportsVoice(cred)) return _abort('voice_unsupported');
    try {
      final mic = _mic = await openMicrophone(webrtc: usesWebrtc(cred));
      if (_disposed) return await _abort(null);
      final provider = _provider = makeProvider(
        cred,
        mic,
        VoiceHooks(
          transcript: _addLine,
          error: (m) => _event('provider_error', {'message': m}),
          dropped: () => pause('network'),
          userSpeaking: () => _userOn,
        ),
        (sdp) async => (await _post('gpt-live', {'sdp': sdp}))['sdp'] as String,
      );
      await provider.connect();
      if (_disposed) return await _abort(null);
      await _post('connected');
    } on MicDenied {
      return _abort('mic_denied');
    } on ApiError catch (e) {
      return _abort(e.code);
    } catch (e) {
      debugPrint('voice connect failed: $e');
      return _abort('connect_failed');
    }
    if (_disposed) {
      // Left the room while it was connecting.
      await _release();
      return _tellPaused('left');
    }
    _connectedAt = _last = _lastActivity = _now;
    _recorder = ChunkRecorder(_api, session.id, (out['segment'] as num).round(), _segmentStartMs);
    _pcm = _mic!.pcm.listen((pcm) {
      _micLevel = max(rms(pcm), _micLevel * 0.6); // Quick up, soft down between small buffers.
      _recorder?.add(pcm);
    }, onError: (Object _) => pause('device'));
    _timers
      ..add(Timer.periodic(const Duration(milliseconds: _tickMs), (_) => _tick()))
      ..add(Timer.periodic(_heartbeat, (_) => _beat()))
      ..add(Timer.periodic(const Duration(seconds: 3), (_) => _flush()));
    _set(() => phase = Phase.live);
  }

  void _fail(String code) => _set(() {
    phase = Phase.error;
    error = code;
  });

  /// The connection never became live: release everything and tell the API.
  Future<void> _abort(String? code) async {
    await _release();
    try {
      await _post('connect-failed');
    } on ApiError {
      // The server clears it by itself when heartbeats don't arrive.
    }
    if (code != null) _fail(code);
  }

  void _addLine(String who, String text, {required bool append}) {
    final prev = lines.lastOrNull;
    if (append && prev?.who == who) {
      prev!.text += text;
    } else {
      if (prev != null) _closeLine(prev);
      lines.add(Line(who, text.trimLeft(), _sessionMs));
    }
    _set(() {});
  }

  void _closeLine(Line l) => _event(l.who == 'tutor' ? 'tutor_turn' : 'user_turn', {'text': l.text, 'start_ms': l.startMs});

  void _tick() {
    if (phase != Phase.live) return;
    final now = _now, dt = now - _last;
    _last = now;
    final out = _provider?.outputLevel ?? 0;
    // The partner's speaking times let the evaluator drop words the microphone picked up.
    if (out > _tutorOnLevel) {
      _tutorOffSince = null;
      if (!_tutorOn) _event('tutor_speech_started');
      _tutorOn = true;
    } else if (_tutorOn) {
      _tutorOffSince ??= now;
      if (now - _tutorOffSince! > _tutorOffMs) {
        _tutorOn = false;
        _event('tutor_speech_stopped');
      }
    }
    if (_micLevel > (_tutorOn ? _micOnOverTutor : _micOn)) {
      _userOffSince = null;
      if (!_userOn) _event('user_speech_started');
      _userOn = true;
    } else if (_userOn) {
      _userOffSince ??= now;
      if (now - _userOffSince! > _userOffMs) {
        _userOn = false;
        _event('user_speech_stopped');
      }
    }
    if (_userOn) userMs += dt;
    if (_tutorOn) tutorMs += dt;
    if (_userOn || _tutorOn || holding) _lastActivity = now;
    _set(() {
      level = min(1, _tutorOn ? out * 5 : _micLevel * 8);
      remainingMs = max(0, _remainingAtConnect - (now - _connectedAt!));
    });
    if (now - _lastActivity > _silencePauseMs) pause('silence');
  }

  Future<void> _beat() async {
    try {
      final hb = await _post('heartbeat');
      if (_connectedAt == null) return;
      _remainingAtConnect = (hb['remaining_ms'] as num).round() + (_now - _connectedAt!);
      if (hb['should_wrap_up'] == true && !_wrapped) {
        _wrapped = true;
        _provider?.notify('About one minute left. Let the learner finish their idea, then wrap up warmly in one or two lines.');
      }
      if (hb['should_finish'] == true) await finish();
    } on ApiError catch (e) {
      if (e.status == 409 && phase == Phase.live) {
        await _release();
        _fail(e.code);
      }
    }
  }

  /// "Hold to think".
  void hold(bool on) {
    if (phase != Phase.live || on == holding) return;
    _provider?.hold(on);
    _event(on ? 'hold_started' : 'hold_stopped');
    _set(() => holding = on);
  }

  Future<void> _release() async {
    for (final t in _timers) {
      t.cancel();
    }
    _timers.clear();
    if (_connectedAt != null && lines.isNotEmpty) _closeLine(lines.last);
    _segmentStartMs = _sessionMs;
    _connectedAt = null;
    _userOn = _tutorOn = holding = false;
    level = _micLevel = 0;
    final provider = _provider, pcm = _pcm, mic = _mic, recorder = _recorder;
    _provider = null;
    _pcm = null;
    _mic = null;
    _recorder = null;
    // Each step on its own: a failing close must not leave the microphone open.
    for (final step in [() => pcm?.cancel(), () => provider?.close(), () => mic?.close(), () => recorder?.stop()]) {
      try {
        await step();
      } catch (e) {
        debugPrint('voice release: $e');
      }
    }
  }

  Future<void> pause([String reason = 'user']) async {
    if (phase != Phase.live) return;
    _set(() {
      phase = Phase.paused;
      pauseReason = reason;
    });
    await _release();
    await _flush();
    await _tellPaused(reason);
  }

  Future<void> _tellPaused(String reason) async {
    try {
      await _post('pause', {'reason': reason});
    } on ApiError {
      // Offline: the server marks it stale and the next start resumes it.
    }
  }

  Future<void> finish() async {
    if (phase == Phase.finishing || phase == Phase.finished) return;
    _set(() => phase = Phase.finishing);
    await _release();
    await _flush();
    try {
      session = PracticeSession(await _post('finish', {'user_speech_ms': userMs.round(), 'tutor_speech_ms': tutorMs.round()}));
      _set(() => phase = Phase.finished);
    } on ApiError catch (e) {
      _fail(e.code);
    }
  }

  @override
  void dispose() {
    _disposed = true;
    // Leaving the room in the middle keeps the session, paused.
    if (phase == Phase.live) {
      pause('left');
    } else {
      _release();
    }
    super.dispose();
  }
}
