import 'dart:math';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:ingleis/core/api.dart';
import 'package:ingleis/voice/recorder.dart';
import 'package:ingleis/voice/wav.dart';

Int16List tone(int samples, {double hz = 440, int rate = sampleRate, int amp = 12000}) =>
    Int16List.fromList([for (var i = 0; i < samples; i++) (sin(2 * pi * hz * i / rate) * amp).round()]);

/// The other half of IMA ADPCM, straight from the format's description.
List<int> decode(Uint8List wav) {
  const steps = [
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, //
    157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, //
    1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, //
    12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
  ];
  const move = [-1, -1, -1, -1, 2, 4, 6, 8];
  final out = <int>[];
  for (var at = 48; at + 512 <= wav.length; at += 512) {
    final b = ByteData.sublistView(wav, at, at + 512);
    var p = b.getInt16(0, Endian.little), index = b.getUint8(2);
    out.add(p);
    for (var i = 4; i < 512; i++) {
      for (final code in [b.getUint8(i) & 15, b.getUint8(i) >> 4]) {
        final s = steps[index];
        final d = (s >> 3) + (code & 4 != 0 ? s : 0) + (code & 2 != 0 ? s >> 1 : 0) + (code & 1 != 0 ? s >> 2 : 0);
        p = (p + (code & 8 != 0 ? -d : d)).clamp(-32768, 32767);
        index = (index + move[code & 7]).clamp(0, 88);
        out.add(p);
      }
    }
  }
  return out;
}

void main() {
  group('resampler', () {
    test('48 kHz stereo becomes a third of the frames, whatever the chunk size', () {
      final mono = tone(48000, rate: 48000);
      final stereo = Int16List.fromList([for (final v in mono) ...[v, v]]);
      final whole = Resampler().add(stereo, 48000, 2);
      final r = Resampler();
      final parts = [for (var i = 0; i < stereo.length; i += 960) ...r.add(Int16List.sublistView(stereo, i, min(i + 960, stereo.length)), 48000, 2)];
      expect(whole.length, closeTo(16000, 1));
      expect(parts, whole);
      expect(rms(whole), closeTo(rms(mono), 0.01));
    });

    test('44.1 kHz and 8 kHz keep the duration', () {
      expect(Resampler().add(tone(44100), 44100, 1).length, closeTo(16000, 1));
      expect(Resampler().add(tone(8000), 8000, 1).length, closeTo(16000, 2));
    });
  });

  group('ADPCM stream', () {
    test('chunks joined byte by byte decode to what was said', () {
      final said = tone(sampleRate * 2);
      final enc = AdpcmStream();
      final file = BytesBuilder();
      for (var i = 0; i < said.length; i += 700) {
        enc.add(Int16List.sublistView(said, i, min(i + 700, said.length)));
        if (i % 7000 == 0) file.add(enc.take());
      }
      file.add(enc.take(flush: true));
      final bytes = file.toBytes();
      expect(String.fromCharCodes(bytes.sublist(0, 4)), 'RIFF');
      expect((bytes.length - 48) % 512, 0);
      expect(bytes.length, lessThan(said.length * 2 / 3.9));
      final heard = decode(bytes);
      expect(heard.length, greaterThanOrEqualTo(said.length));
      var err = 0.0;
      for (var i = 200; i < said.length; i++) {
        err += pow(heard[i] - said[i], 2);
      }
      expect(sqrt(err / said.length), lessThan(600)); // About 5% of the tone's peak.
    });

    test('nothing recorded, nothing sent', () => expect(AdpcmStream().take(flush: true), isEmpty));
  });

  test('a WAV file says its real size', () {
    final f = ByteData.sublistView(wavFile(tone(100)));
    expect(f.lengthInBytes, 244);
    expect(f.getUint32(40, Endian.little), 200);
    expect(f.getUint32(4, Endian.little), 236);
  });

  group('chunk recorder', () {
    ChunkRecorder recorder(Future<http.Response> Function(http.Request) answer) => ChunkRecorder(
      Api(Uri.parse('https://ingleis.test'), client: MockClient(answer)),
      's1', 2, 5000, //
      chunk: const Duration(seconds: 1), retryDelay: Duration.zero,
    );

    test('sends numbered chunks in order and retries a failed one', () async {
      final sent = <String>[];
      var fail = true;
      final r = recorder((q) async {
        sent.add(q.url.queryParameters['seq']!);
        expect(q.url.queryParameters['segment'], '2');
        expect(q.url.queryParameters['segment_start_ms'], '5000');
        if (fail) {
          fail = false;
          return http.Response('', 502);
        }
        return http.Response('', 204);
      });
      r.add(tone(sampleRate));
      r.add(tone(sampleRate));
      r.add(tone(100));
      await r.stop();
      expect(sent, ['0', '0', '1', '2']);
      expect(r.failed, 0);
    });

    test('counts what it could not send, and stops at a closed session', () async {
      var calls = 0;
      final down = recorder((_) async => throw http.ClientException('offline'))..add(tone(100));
      await down.stop();
      expect(down.failed, 1);
      final closed = recorder((_) async {
        calls++;
        return http.Response('{}', 409);
      })..add(tone(100));
      await closed.stop();
      expect((calls, closed.failed), (1, 0));
    });
  });
}
