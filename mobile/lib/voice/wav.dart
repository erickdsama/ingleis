import 'dart:math';
import 'dart:typed_data';

/// Everything we record is 16 kHz mono, which is what Whisper wants.
const sampleRate = 16000;

/// Any PCM16 stream to 16 kHz mono: averages channels and the source samples behind each output
/// sample. Keeps its position between calls, so chunk edges don't click.
class Resampler {
  double _acc = 0;
  int _count = 0;
  double _pos = 0;

  Int16List add(Int16List pcm, int rate, int channels) {
    if (rate == sampleRate && channels == 1) return pcm;
    final step = sampleRate / rate;
    final out = <int>[];
    for (var i = 0; i + channels <= pcm.length; i += channels) {
      var s = 0;
      for (var c = 0; c < channels; c++) {
        s += pcm[i + c];
      }
      _acc += s / channels;
      _count++;
      _pos += step;
      while (_pos >= 1) {
        // Below 16 kHz (some Bluetooth headsets use 8 kHz) this repeats the last value.
        _pos -= 1;
        out.add(_count > 0 ? (_acc / _count).round() : (out.isEmpty ? 0 : out.last));
        _acc = 0;
        _count = 0;
      }
    }
    return Int16List.fromList(out);
  }
}

/// Loudness 0..1.
double rms(Int16List pcm) {
  if (pcm.isEmpty) return 0;
  var sum = 0.0;
  for (final v in pcm) {
    sum += v * v;
  }
  return sqrt(sum / pcm.length) / 32768;
}

/// A finished recording as a plain WAV file.
Uint8List wavFile(Int16List pcm) {
  final data = Uint8List(44 + pcm.length * 2);
  final b = ByteData.sublistView(data);
  _riff(b, format: 1, fmtSize: 16, byteRate: sampleRate * 2, blockAlign: 2, bits: 16, dataSize: pcm.length * 2, headerSize: 44);
  for (var i = 0; i < pcm.length; i++) {
    b.setInt16(44 + i * 2, pcm[i], Endian.little);
  }
  return data;
}

void _riff(ByteData b, {required int format, required int fmtSize, required int byteRate, required int blockAlign, required int bits, required int dataSize, required int headerSize}) {
  void tag(int at, String s) {
    for (var i = 0; i < 4; i++) {
      b.setUint8(at + i, s.codeUnitAt(i));
    }
  }

  tag(0, 'RIFF');
  b.setUint32(4, min(0xFFFFFFFF, dataSize + headerSize - 8), Endian.little);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  b.setUint32(16, fmtSize, Endian.little);
  b.setUint16(20, format, Endian.little);
  b.setUint16(22, 1, Endian.little);
  b.setUint32(24, sampleRate, Endian.little);
  b.setUint32(28, byteRate, Endian.little);
  b.setUint16(32, blockAlign, Endian.little);
  b.setUint16(34, bits, Endian.little);
  tag(headerSize - 8, 'data');
  b.setUint32(headerSize - 4, dataSize, Endian.little);
}

/// IMA ADPCM in a WAV that never ends: 4 bits per sample, about 8 KB per second (15 MB for a
/// 30-minute talk instead of 58 MB of PCM).
///
/// The server joins a segment's chunks byte by byte into one file, so only the first chunk carries
/// the header, with the "unknown length" size that streaming tools use.
class AdpcmStream {
  static const _blockAlign = 512;

  /// One sample in the block header plus two per remaining byte.
  static const samplesPerBlock = 1 + (_blockAlign - 4) * 2;

  static const _steps = [
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, //
    118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, //
    1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, //
    6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
  ];
  static const _indexMove = [-1, -1, -1, -1, 2, 4, 6, 8];

  final _pending = <int>[];
  final _out = BytesBuilder();
  bool _started = false;
  int _index = 0;

  void add(Int16List pcm) {
    _pending.addAll(pcm);
    var at = 0;
    while (_pending.length - at >= samplesPerBlock) {
      _block(at);
      at += samplesPerBlock;
    }
    if (at > 0) _pending.removeRange(0, at);
  }

  /// The bytes encoded since the last call. [flush] pads the last block with silence.
  Uint8List take({bool flush = false}) {
    if (flush && _pending.isNotEmpty) add(Int16List(samplesPerBlock - _pending.length));
    return _out.takeBytes();
  }

  void _block(int at) {
    if (!_started) {
      _started = true;
      final head = Uint8List(48);
      final b = ByteData.sublistView(head);
      _riff(b, format: 0x11, fmtSize: 20, byteRate: sampleRate * _blockAlign ~/ samplesPerBlock, blockAlign: _blockAlign, bits: 4, dataSize: 0xFFFFFFFF, headerSize: 48);
      b.setUint16(36, 2, Endian.little);
      b.setUint16(38, samplesPerBlock, Endian.little);
      _out.add(head);
    }
    final block = Uint8List(_blockAlign);
    var predictor = _pending[at];
    ByteData.sublistView(block)
      ..setInt16(0, predictor, Endian.little)
      ..setUint8(2, _index);
    for (var i = 1; i < samplesPerBlock; i++) {
      final step = _steps[_index];
      var diff = _pending[at + i] - predictor;
      var code = 0;
      if (diff < 0) {
        code = 8;
        diff = -diff;
      }
      var delta = step >> 3;
      if (diff >= step) {
        code |= 4;
        diff -= step;
        delta += step;
      }
      if (diff >= step >> 1) {
        code |= 2;
        diff -= step >> 1;
        delta += step >> 1;
      }
      if (diff >= step >> 2) {
        code |= 1;
        delta += step >> 2;
      }
      predictor = (predictor + (code & 8 != 0 ? -delta : delta)).clamp(-32768, 32767);
      _index = (_index + _indexMove[code & 7]).clamp(0, 88);
      final byte = 4 + ((i - 1) >> 1);
      block[byte] |= (i - 1).isEven ? code : code << 4;
    }
    _out.add(block);
  }
}
