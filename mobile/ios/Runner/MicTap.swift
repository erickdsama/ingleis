import AVFoundation
import Flutter
import WebRTC
import flutter_webrtc

/// Copies the samples WebRTC captures from the microphone to Dart, for the level meter and the
/// recording we evaluate. Opening the microphone a second time can silence one of the two.
final class MicTap: NSObject, FlutterStreamHandler, RTCAudioRenderer {
  private var track: LocalAudioTrack?
  private var events: FlutterEventSink?

  static func register(with messenger: FlutterBinaryMessenger) {
    FlutterEventChannel(name: "ingleis/mic_tap", binaryMessenger: messenger).setStreamHandler(MicTap())
  }

  func onListen(withArguments arguments: Any?, eventSink sink: @escaping FlutterEventSink) -> FlutterError? {
    guard let id = arguments as? String,
      let found = FlutterWebRTCPlugin.sharedSingleton()?.localTracks?[id] as? LocalAudioTrack
    else {
      return FlutterError(code: "no_track", message: "Microphone track not found", details: nil)
    }
    track?.remove(self)
    events = sink
    track = found
    found.add(self)
    return nil
  }

  func onCancel(withArguments arguments: Any?) -> FlutterError? {
    track?.remove(self)
    track = nil
    events = nil
    return nil
  }

  /// Runs on WebRTC's audio thread: copy the first channel as PCM16 and leave.
  func render(pcmBuffer: AVAudioPCMBuffer) {
    let n = Int(pcmBuffer.frameLength)
    let stride = pcmBuffer.stride
    var samples = [Int16](repeating: 0, count: n)
    if let ints = pcmBuffer.int16ChannelData?[0] {
      for i in 0..<n { samples[i] = ints[i * stride] }
    } else if let floats = pcmBuffer.floatChannelData?[0] {
      for i in 0..<n { samples[i] = Int16(max(-1, min(1, floats[i * stride])) * 32767) }
    } else {
      return
    }
    let data = samples.withUnsafeBufferPointer { Data(buffer: $0) }
    let rate = Int(pcmBuffer.format.sampleRate)
    DispatchQueue.main.async { [weak self] in
      self?.events?(["data": FlutterStandardTypedData(bytes: data), "rate": rate, "channels": 1])
    }
  }
}
