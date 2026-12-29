package app.ingleis

import android.os.Handler
import android.os.Looper
import com.cloudwebrtc.webrtc.FlutterWebRTCPlugin
import com.cloudwebrtc.webrtc.audio.LocalAudioTrack
import io.flutter.plugin.common.EventChannel
import org.webrtc.AudioTrackSink
import java.nio.ByteBuffer

/**
 * Copies the samples WebRTC captures from the microphone to Dart, for the level meter and the
 * recording we evaluate. Opening the microphone a second time can silence one of the two.
 */
class MicTap : EventChannel.StreamHandler, AudioTrackSink {
    private val main = Handler(Looper.getMainLooper())
    private var track: LocalAudioTrack? = null
    private var events: EventChannel.EventSink? = null

    override fun onListen(arguments: Any?, sink: EventChannel.EventSink) {
        val found = FlutterWebRTCPlugin.sharedSingleton?.getLocalTrack(arguments as String) as? LocalAudioTrack
        if (found == null) {
            sink.error("no_track", "Microphone track not found", null)
            return
        }
        track?.removeSink(this)
        events = sink
        track = found
        found.addSink(this)
    }

    override fun onCancel(arguments: Any?) {
        track?.removeSink(this)
        track = null
        events = null
    }

    /** Runs on WebRTC's audio thread: copy and leave. */
    override fun onData(data: ByteBuffer, bitsPerSample: Int, rate: Int, channels: Int, frames: Int, timestampMs: Long) {
        if (bitsPerSample != 16) return
        val bytes = ByteArray(data.remaining())
        data.get(bytes)
        main.post { events?.success(mapOf("data" to bytes, "rate" to rate, "channels" to channels)) }
    }
}
