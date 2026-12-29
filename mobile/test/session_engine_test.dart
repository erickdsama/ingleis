import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:ingleis/core/api.dart';
import 'package:ingleis/core/models.dart';
import 'package:ingleis/voice/mic.dart';
import 'package:ingleis/voice/session_engine.dart';

import 'fakes.dart';

/// One session with a fake microphone, partner and server, on a fake clock.
class Room {
  Room(this.time, {Map<String, Object?> answers = const {}, String transport = 'webrtc-relay', this.voiceError, bool micDenied = false}) {
    server = FakeServer({
      'POST /v1/sessions/s1/start': (Json? _) => {
        'session': session(status: 'active', activeMs: activeMs),
        'credential': {'transport': transport},
        'segment': ++segment,
        'remaining_ms': 900000 - activeMs,
      },
      for (final p in ['connected', 'connect-failed', 'events', 'pause']) 'POST /v1/sessions/s1/$p': const <String, Object?>{},
      'POST /v1/sessions/s1/heartbeat': (Json? _) => {'remaining_ms': 600000, 'should_wrap_up': wrapUp, 'should_finish': shouldFinish},
      'POST /v1/sessions/s1/finish': session(status: 'finished'),
      'PUT /v1/sessions/s1/audio': 204,
      ...answers,
    });
    engine = SessionEngine(
      Api(Uri.parse('https://ingleis.test'), client: server.client),
      'phone', PracticeSession(session()), //
      openMicrophone: ({required webrtc}) async => micDenied ? throw MicDenied() : mic = FakeMic(),
      makeProvider: (_, _, hooks, _) => voice = FakeVoice(hooks)..failWith = voiceError,
    );
  }

  final FakeAsync time;
  final Object? voiceError;
  late final FakeServer server;
  late final SessionEngine engine;
  late FakeMic mic;
  late FakeVoice voice;
  int segment = 0, activeMs = 0;
  bool wrapUp = false, shouldFinish = false;

  void start({bool takeOver = false}) {
    engine.start(takeOver: takeOver);
    wait(0);
  }

  void wait(int ms) => time.elapse(Duration(milliseconds: ms));

  /// Talks in 20 ms buffers, the way the phone delivers them.
  void talk(int ms, double level) {
    for (var i = 0; i < ms; i += 20) {
      mic.say(20, level);
      wait(20);
    }
  }
}

void room(String name, void Function(Room Function({Map<String, Object?> answers, String transport, Object? voiceError, bool micDenied}) make) body) => test(
  name,
  () => fakeAsync(
    (time) => body(({answers = const {}, transport = 'webrtc-relay', voiceError, micDenied = false}) => Room(time, answers: answers, transport: transport, voiceError: voiceError, micDenied: micDenied)),
  ),
);

void main() {
  room('measures who talks, reports it and finishes', (make) {
    final r = make()..start();
    expect(r.engine.phase, Phase.live);
    r.talk(3000, 0.2);
    r.talk(1000, 0);
    r.voice.outputLevel = 0.1;
    r.talk(2000, 0.03); // The partner's voice leaking into the microphone is not the learner.
    expect(r.engine.speaker, 'tutor');
    r.voice.outputLevel = 0;
    r.talk(1000, 0);
    expect(r.engine.userMs, closeTo(3300, 250));
    expect(r.engine.tutorMs, closeTo(2450, 150));
    r.engine.finish();
    r.wait(100);
    expect(r.engine.phase, Phase.finished);
    expect(r.server.events, ['user_speech_started', 'user_speech_stopped', 'tutor_speech_started', 'tutor_speech_stopped']);
    expect(r.server.bodies('POST /v1/sessions/s1/finish').single!['client_id'], 'phone');
    expect(r.server.called('PUT /v1/sessions/s1/audio'), isTrue);
    expect((r.mic.closed, r.voice.closed), (true, true));
  });

  room('joins transcript pieces into one line per turn', (make) {
    final r = make()..start();
    final say = r.voice.hooks.transcript;
    say('tutor', 'Hey,', append: true);
    say('tutor', ' how are you?', append: true);
    say('user', ' Good', append: true);
    expect(r.engine.lines.map((l) => '${l.who}: ${l.text}'), ['tutor: Hey, how are you?', 'user: Good']);
    r.engine.pause();
    r.wait(100);
    expect(r.server.events, ['tutor_turn', 'user_turn']);
  });

  room('hold to think silences the partner until released', (make) {
    final r = make()..start();
    r.engine.hold(true);
    r.engine.hold(true);
    expect(r.engine.holding, isTrue);
    r.engine.hold(false);
    expect(r.voice.holds, [true, false]);
  });

  room('pauses alone after two silent minutes, but not while thinking', (make) {
    final r = make()..start();
    r.engine.hold(true);
    r.wait(150000);
    expect(r.engine.phase, Phase.live);
    r.engine.hold(false);
    r.wait(121000);
    expect((r.engine.phase, r.engine.pauseReason), (Phase.paused, 'silence'));
    expect(r.server.bodies('POST /v1/sessions/s1/pause').single!['reason'], 'silence');
  });

  room('a dropped connection pauses, and resuming opens a new segment', (make) {
    final r = make()..start();
    r.talk(1000, 0.2);
    r.voice.hooks.dropped();
    r.wait(100);
    expect((r.engine.phase, r.engine.pauseReason), (Phase.paused, 'network'));
    expect(r.mic.closed, isTrue);
    r.activeMs = 1000;
    r.start();
    expect(r.engine.phase, Phase.live);
    expect(r.engine.remainingMs, closeTo(899000, 100));
    expect(r.segment, 2);
  });

  room('the server decides when to wrap up and when to end', (make) {
    final r = make()..start();
    r.wrapUp = true;
    r.wait(31000);
    expect(r.voice.notes, hasLength(1));
    r.shouldFinish = true;
    r.wait(15000);
    expect(r.engine.phase, Phase.finished);
  });

  room('taken over by another device: stops and says so', (make) {
    final r = make(answers: {'POST /v1/sessions/s1/heartbeat': (409, 'session_open_elsewhere')})..start();
    r.wait(16000);
    expect((r.engine.phase, r.engine.error, r.mic.closed), (Phase.error, 'session_open_elsewhere', true));
  });

  room('failing to start leaves nothing open and tells the server', (make) {
    final noMic = make(micDenied: true)..start();
    expect(noMic.engine.error, 'mic_denied');
    final noVoice = make(voiceError: StateError('ice'))..start();
    expect((noVoice.engine.error, noVoice.mic.closed), ('connect_failed', true));
    final gemini = make(transport: 'websocket-token')..start();
    expect(gemini.engine.error, 'voice_unsupported');
    for (final r in [noMic, noVoice, gemini]) {
      expect(r.server.called('POST /v1/sessions/s1/connect-failed'), isTrue);
    }
    final noKeys = make(answers: {'POST /v1/sessions/s1/start': (409, 'keys_needed')})..start();
    expect(noKeys.engine.error, 'keys_needed');
  });

  room('leaving the room keeps the session, paused', (make) {
    final r = make()..start();
    r.engine.dispose();
    r.wait(100);
    expect(r.server.bodies('POST /v1/sessions/s1/pause').single!['reason'], 'left');
    expect(r.mic.closed, isTrue);
  });
}
