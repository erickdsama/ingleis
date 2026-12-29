import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_webrtc/flutter_webrtc.dart' show MediaStream;
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:ingleis/core/models.dart';
import 'package:ingleis/voice/mic.dart';
import 'package:ingleis/voice/provider.dart';

Json session({String id = 's1', String status = 'planned', int activeMs = 0, String mode = 'situation', String day = '2026-12-10', String? title}) => {
  'id': id, 'mode': mode, 'status': status, 'planned_minutes': 15, 'active_ms': activeMs, 'created_at': '${day}T12:00:00', //
  'plan': {'title': title ?? 'Job interview'},
};

/// Answers `"METHOD /path"` with JSON, a status code or a function of the request body. Anything
/// not listed is a 404, which is also how a missing endpoint would look.
class FakeServer {
  FakeServer(this.answers);
  final Map<String, Object?> answers;
  final calls = <(String, Json?)>[];

  late final client = MockClient((q) async {
    final key = '${q.method} ${q.url.path}';
    Json? body;
    if (q.headers['content-type']?.startsWith('application/json') ?? false) body = jsonDecode(q.body) as Json;
    calls.add((key, body));
    var a = answers.containsKey(key) ? answers[key] : 404;
    if (a is Function) a = a(body);
    if (a is int) return http.Response('{}', a);
    if (a is (int, String)) return http.Response(jsonEncode({'detail': {'code': a.$2}}), a.$1);
    return http.Response.bytes(utf8.encode(jsonEncode(a)), 200);
  });

  Iterable<Json?> bodies(String key) => calls.where((c) => c.$1 == key).map((c) => c.$2);
  bool called(String key) => bodies(key).isNotEmpty;

  /// Every session event the app reported, in order.
  List<String> get events => [
    for (final b in bodies('POST /v1/sessions/s1/events'))
      for (final e in b!['events'] as List) (e as Json)['type'] as String,
  ];
}

class FakeMic implements Mic {
  /// Not a broadcast stream: cancelling one of those completes outside the fake clock.
  final out = StreamController<Int16List>(sync: true, onCancel: () async {});
  bool closed = false;

  /// [ms] of a steady sound at [level] (0..1).
  void say(int ms, double level) => closed ? null : out.add(Int16List(ms * 16)..fillRange(0, ms * 16, (level * 32767).round()));

  @override
  Stream<Int16List> get pcm => out.stream;
  @override
  MediaStream? get track => null;
  @override
  Future<void> close() async => closed = true;
}

class FakeVoice implements VoiceProvider {
  FakeVoice(this.hooks);
  final VoiceHooks hooks;
  final notes = <String>[], holds = <bool>[];
  bool closed = false;
  Object? failWith;

  @override
  double outputLevel = 0;
  @override
  Future<void> connect() async {
    if (failWith != null) throw failWith!;
  }

  @override
  Future<void> close() async => closed = true;
  @override
  void hold(bool on) => holds.add(on);
  @override
  void notify(String text) => notes.add(text);
}
