import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:http/http.dart' as http;

import '../core/models.dart';
import 'mic.dart';

/// What a provider reports back to the session.
class VoiceHooks {
  const VoiceHooks({required this.transcript, required this.error, required this.dropped, required this.userSpeaking});
  final void Function(String who, String text, {required bool append}) transcript;
  final void Function(String message) error;
  final void Function() dropped;
  final bool Function() userSpeaking;
}

/// One way of talking to the partner. Mirrors `web/src/lib/providers.ts`.
abstract class VoiceProvider {
  Future<void> connect();
  Future<void> close();

  /// Loudness of the partner's voice, 0..1.
  double get outputLevel;

  /// "Hold to think": while on, the partner must not take the turn.
  void hold(bool on);

  /// A silent instruction for the partner ("one minute left, wrap up").
  void notify(String text);
}

/// The phone can't play this provider yet (Gemini Live and the local free voice).
class UnsupportedVoice implements Exception {}

bool usesWebrtc(VoiceCredential c) => c.transport.startsWith('webrtc');
bool supportsVoice(VoiceCredential c) => const {'webrtc-relay', 'webrtc-token', 'browser'}.contains(c.transport);

VoiceProvider createProvider(VoiceCredential c, Mic mic, VoiceHooks hooks, Future<String> Function(String sdp) relay) => switch (c.transport) {
  'webrtc-relay' => GptLive(mic, hooks, relay),
  'webrtc-token' => RealtimeMini(mic, hooks, c),
  'browser' => ScriptedVoice(hooks, c.script),
  _ => throw UnsupportedVoice(),
};

/// Shared WebRTC plumbing for the two OpenAI providers.
abstract class _OpenAi implements VoiceProvider {
  _OpenAi(this.mic, this.hooks);
  final Mic mic;
  final VoiceHooks hooks;
  RTCPeerConnection? _pc;
  RTCDataChannel? _dc;
  RTCVideoRenderer? _webAudio;
  Timer? _stats;
  double _level = 0, _energy = 0, _seconds = 0;
  bool _closing = false;

  Future<String> exchange(String offer);
  void onEvent(Json ev);

  @override
  double get outputLevel => _level;

  Future<void> open({required bool waitForIce}) async {
    final pc = _pc = await createPeerConnection({'sdpSemantics': 'unified-plan'});
    final opened = Completer<void>();
    final gathered = Completer<void>();
    pc.onConnectionState = (s) {
      if (_closing) return;
      if (s == RTCPeerConnectionState.RTCPeerConnectionStateFailed || s == RTCPeerConnectionState.RTCPeerConnectionStateDisconnected) hooks.dropped();
    };
    pc.onIceGatheringState = (s) {
      if (s == RTCIceGatheringState.RTCIceGatheringStateComplete && !gathered.isCompleted) gathered.complete();
    };
    if (kIsWeb) {
      // Phones play remote audio by themselves; a browser needs an element to play it.
      final r = _webAudio = RTCVideoRenderer();
      await r.initialize();
      pc.onTrack = (e) => r.srcObject = e.streams.firstOrNull;
    }
    final stream = mic.track!;
    await pc.addTrack(stream.getAudioTracks().first, stream);
    // The data channel and its listeners must exist before the offer.
    final dc = _dc = await pc.createDataChannel('oai-events', RTCDataChannelInit());
    dc.onDataChannelState = (s) {
      if (s == RTCDataChannelState.RTCDataChannelOpen && !opened.isCompleted) opened.complete();
    };
    dc.onMessage = (m) {
      if (m.isBinary) return;
      try {
        onEvent(jsonDecode(m.text) as Json);
      } on FormatException {
        // Ignore malformed events.
      }
    };
    await pc.setLocalDescription(await pc.createOffer());
    // Enough candidates by 3 s; don't hang on a slow network.
    if (waitForIce) await gathered.future.timeout(const Duration(seconds: 3), onTimeout: () {});
    final local = await pc.getLocalDescription();
    await pc.setRemoteDescription(RTCSessionDescription(await exchange(local!.sdp!), 'answer'));
    await opened.future.timeout(const Duration(seconds: 15));
    _stats = Timer.periodic(const Duration(milliseconds: 100), (_) => _measure());
  }

  /// WebRTC reports accumulated energy; the difference between two reads is the loudness between
  /// them (webrtc-stats: rms = sqrt(Δenergy / Δduration)).
  Future<void> _measure() async {
    try {
      for (final r in await _pc?.getStats() ?? const <StatsReport>[]) {
        if (r.type != 'inbound-rtp' || r.values['kind'] != 'audio') continue;
        final e = _num(r.values['totalAudioEnergy']), s = _num(r.values['totalSamplesDuration']);
        if (s > _seconds) _level = sqrt(max(0, e - _energy) / (s - _seconds));
        _energy = e;
        _seconds = s;
      }
    } catch (_) {
      // The connection closed while we were asking.
    }
  }

  static double _num(Object? v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;

  void send(Json ev) {
    if (_dc?.state == RTCDataChannelState.RTCDataChannelOpen) _dc!.send(RTCDataChannelMessage(jsonEncode(ev)));
  }

  @override
  Future<void> close() async {
    _closing = true;
    _stats?.cancel();
    _level = 0;
    await _dc?.close();
    await _pc?.close();
    await _pc?.dispose();
    await _webAudio?.dispose();
    _pc = null;
    _dc = null;
  }
}

/// GPT-Live: listens while it talks. Our API relays the SDP offer, so no key reaches the phone.
class GptLive extends _OpenAi {
  GptLive(super.mic, super.hooks, this._relay);
  final Future<String> Function(String sdp) _relay;
  final _started = Completer<void>();
  final _closed = Completer<void>();

  @override
  Future<void> connect() async {
    await open(waitForIce: true);
    await _started.future.timeout(const Duration(seconds: 15));
  }

  @override
  Future<String> exchange(String offer) => _relay(offer);

  @override
  void hold(bool on) => send({'type': on ? 'session.input_audio.mute' : 'session.input_audio.unmute'});

  @override
  void notify(String text) => send({'type': 'session.instructions.append', 'delegation_id': null, 'content': text});

  @override
  void onEvent(Json ev) {
    switch (ev['type']) {
      case 'session.started':
        if (!_started.isCompleted) _started.complete();
      case 'session.input_transcript.delta':
        hooks.transcript('user', ev['delta'] as String? ?? '', append: true);
      case 'session.output_transcript.delta':
        hooks.transcript('tutor', ev['delta'] as String? ?? '', append: true);
      case 'session.closed':
        if (!_closed.isCompleted) _closed.complete();
      case 'error':
        hooks.error((ev['error'] as Map?)?['message'] as String? ?? 'error');
    }
  }

  @override
  Future<void> close() async {
    if (_dc?.state == RTCDataChannelState.RTCDataChannelOpen) {
      // Ends billing on the provider's side; don't wait forever for the goodbye.
      _closing = true;
      send({'type': 'session.close'});
      await _closed.future.timeout(const Duration(seconds: 5), onTimeout: () {});
    }
    await super.close();
  }
}

/// gpt-realtime mini: turn based, with a short-lived token.
class RealtimeMini extends _OpenAi {
  RealtimeMini(super.mic, super.hooks, this._cred);
  final VoiceCredential _cred;

  @override
  Future<void> connect() async {
    await open(waitForIce: false);
    send({'type': 'response.create'}); // The partner opens.
  }

  @override
  Future<String> exchange(String offer) async {
    // Bytes, because a String body would add "; charset=utf-8" to the content type.
    final r = await http.post(Uri.parse(_cred.connectUrl), headers: {'Authorization': 'Bearer ${_cred.token}', 'Content-Type': 'application/sdp'}, body: utf8.encode(offer));
    if (r.statusCode >= 300) throw StateError('realtime ${r.statusCode}');
    return r.body;
  }

  @override
  void hold(bool on) {
    // Keep detecting speech, but don't answer by itself while held.
    send({
      'type': 'session.update',
      'session': {
        'type': 'realtime',
        'audio': {
          'input': {
            'turn_detection': {'type': 'semantic_vad', 'eagerness': 'low', 'create_response': !on, 'interrupt_response': true},
          },
        },
      },
    });
    if (!on) send({'type': 'response.create'});
  }

  @override
  void notify(String text) => send({
    'type': 'conversation.item.create',
    'item': {
      'type': 'message',
      'role': 'system',
      'content': [
        {'type': 'input_text', 'text': text},
      ],
    },
  });

  @override
  void onEvent(Json ev) {
    final text = ev['transcript'] as String? ?? '';
    switch (ev['type']) {
      case 'conversation.item.input_audio_transcription.completed':
        if (text.isNotEmpty) hooks.transcript('user', text, append: false);
      case 'response.output_audio_transcript.done':
        if (text.isNotEmpty) hooks.transcript('tutor', text, append: false);
      case 'error':
        hooks.error((ev['error'] as Map?)?['message'] as String? ?? 'error');
    }
  }
}

/// No keys on the server: reads a short script with the phone's own voice. Robotic by design; it
/// only exists so the flow works end to end while developing.
class ScriptedVoice implements VoiceProvider {
  ScriptedVoice(this.hooks, this.script);
  final VoiceHooks hooks;
  final List<String> script;
  final _tts = FlutterTts();
  final _rnd = Random();
  bool _closed = false, _speaking = false, _held = false;

  @override
  double get outputLevel => _speaking ? 0.06 + _rnd.nextDouble() * 0.06 : 0;
  @override
  void hold(bool on) => _held = on;
  @override
  void notify(String text) {}

  @override
  Future<void> connect() async {
    unawaited(_run());
  }

  Future<void> _say(String text) async {
    hooks.transcript('tutor', text, append: false);
    _speaking = true;
    try {
      await _tts.setLanguage('en-US');
      await _tts.awaitSpeakCompletion(true);
      await _tts.speak(text).timeout(Duration(milliseconds: 2000 + text.split(' ').length * 450));
    } catch (_) {
      // No voice installed: the line still shows in the captions.
    }
    _speaking = false;
  }

  Future<void> _run() async {
    for (final line in script) {
      if (_closed) return;
      await _say(line);
      final since = Stopwatch()..start();
      final quiet = Stopwatch()..start();
      var heard = false;
      while (!_closed && since.elapsed.inSeconds < 60) {
        await Future<void>.delayed(const Duration(milliseconds: 200));
        if (hooks.userSpeaking() || _held) {
          heard = true;
          quiet.reset();
        } else if (heard && quiet.elapsedMilliseconds > 1500) {
          break;
        }
      }
    }
  }

  @override
  Future<void> close() async {
    _closed = true;
    await _tts.stop();
  }
}
