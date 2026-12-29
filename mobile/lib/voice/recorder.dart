import 'dart:async';
import 'dart:typed_data';

import '../core/api.dart';
import 'wav.dart';

/// Uploads the learner's microphone in ~10 s chunks while they talk, so a crash loses at most the
/// last few seconds. This recording, not the provider's audio, is what gets evaluated.
class ChunkRecorder {
  ChunkRecorder(this._api, this._sessionId, this._segment, this._segmentStartMs, {this.chunk = const Duration(seconds: 10), this.retryDelay = const Duration(milliseconds: 500)});

  final Api _api;
  final String _sessionId;
  final int _segment, _segmentStartMs;
  final Duration chunk, retryDelay;

  final _enc = AdpcmStream();
  int _samples = 0;
  int _seq = 0;
  Future<void> _queue = Future.value();
  int failed = 0;

  void add(Int16List pcm) {
    _enc.add(pcm);
    _samples += pcm.length;
    if (_samples >= sampleRate * chunk.inMilliseconds / 1000) _cut();
  }

  void _cut({bool flush = false}) {
    _samples = 0;
    final bytes = _enc.take(flush: flush);
    if (bytes.isEmpty) return;
    final seq = _seq++;
    _queue = _queue.then((_) => _upload(bytes, seq));
  }

  Future<void> _upload(Uint8List bytes, int seq) async {
    final path = '/v1/sessions/$_sessionId/audio?segment=$_segment&seq=$seq&segment_start_ms=$_segmentStartMs';
    for (var attempt = 0; attempt < 4; attempt++) {
      try {
        await _api.upload('PUT', path, bytes, 'audio/wav');
        return;
      } on ApiError catch (e) {
        if (e.status == 409) return; // Session closed: nothing left to do.
      }
      await Future<void>.delayed(retryDelay * (1 << attempt));
    }
    failed++;
  }

  /// Resolves once every chunk was sent (or given up on).
  Future<void> stop() async {
    _cut(flush: true);
    await _queue;
  }
}
