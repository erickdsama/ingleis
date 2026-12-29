import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' as rtc;
import 'package:record/record.dart';

import 'wav.dart';

/// The learner's microphone as 16 kHz mono PCM: for the level meter and for the recording that gets
/// evaluated. [track] is set when the voice provider talks over WebRTC and needs the live track.
abstract class Mic {
  Stream<Int16List> get pcm;
  rtc.MediaStream? get track;
  Future<void> close();
}

class MicDenied implements Exception {}

/// Asks once; the system remembers the answer.
Future<bool> askForMic({bool request = true}) async {
  final r = AudioRecorder();
  try {
    return await r.hasPermission(request: request);
  } finally {
    await r.dispose();
  }
}

/// Opens the microphone for a session. WebRTC owns the microphone when it is in use (opening it a
/// second time can silence one of the two on some phones), so there we listen to WebRTC's own
/// capture through a small native tap.
Future<Mic> openMic({required bool webrtc}) async {
  if (!await askForMic()) throw MicDenied();
  if (!webrtc) return _RecorderMic.open();
  final stream = await rtc.navigator.mediaDevices.getUserMedia({
    'audio': {'echoCancellation': true, 'noiseSuppression': true, 'autoGainControl': true},
    'video': false,
  });
  if (kIsWeb) return _RtcMic(stream, await _RecorderMic.open());
  await rtc.Helper.setSpeakerphoneOnButPreferBluetooth();
  return _TapMic(stream);
}

class _RecorderMic implements Mic {
  _RecorderMic(this._rec, this.pcm);
  final AudioRecorder _rec;

  @override
  final Stream<Int16List> pcm;
  @override
  rtc.MediaStream? get track => null;

  static Future<_RecorderMic> open() async {
    final rec = AudioRecorder();
    final bytes = await rec.startStream(
      const RecordConfig(encoder: AudioEncoder.pcm16bits, sampleRate: sampleRate, numChannels: 1, echoCancel: true, noiseSuppress: true, autoGain: true),
    );
    return _RecorderMic(rec, bytes.map(pcm16).asBroadcastStream());
  }

  @override
  Future<void> close() async {
    await _rec.stop();
    await _rec.dispose();
  }
}

/// iOS and Android: samples come from WebRTC's capture (see MicTap.kt and MicTap.swift).
class _TapMic implements Mic {
  _TapMic(this.track);
  static const _channel = EventChannel('ingleis/mic_tap');
  final _resampler = Resampler();

  @override
  final rtc.MediaStream track;

  @override
  late final Stream<Int16List> pcm = _channel.receiveBroadcastStream(track.getAudioTracks().first.id).map((e) {
    final m = e as Map;
    return _resampler.add(pcm16(m['data'] as Uint8List), m['rate'] as int, m['channels'] as int);
  }).asBroadcastStream();

  @override
  Future<void> close() => _stop(track);
}

/// Browsers can share the microphone, so development on the web records next to WebRTC.
class _RtcMic implements Mic {
  _RtcMic(this.track, this._rec);
  final _RecorderMic _rec;

  @override
  final rtc.MediaStream track;
  @override
  Stream<Int16List> get pcm => _rec.pcm;

  @override
  Future<void> close() async {
    await _rec.close();
    await _stop(track);
  }
}

Future<void> _stop(rtc.MediaStream s) async {
  for (final t in s.getTracks()) {
    await t.stop();
  }
  await s.dispose();
}

/// Copies when the bytes don't start on an even offset, which Int16List can't view.
Int16List pcm16(Uint8List b) {
  final n = b.lengthInBytes ~/ 2;
  return b.offsetInBytes.isEven ? Int16List.view(b.buffer, b.offsetInBytes, n) : Int16List.view(Uint8List.fromList(b).buffer, 0, n);
}

/// One short clip (review, "say it again").
class Clip {
  Mic? _mic;
  StreamSubscription<Int16List>? _sub;
  final _pcm = <int>[];

  Future<void> start() async {
    _mic = await openMic(webrtc: false);
    _sub = _mic!.pcm.listen(_pcm.addAll);
  }

  Future<Uint8List> stop() async {
    await _sub?.cancel();
    await _mic?.close();
    _mic = null;
    return wavFile(Int16List.fromList(_pcm));
  }
}
