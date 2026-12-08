//! Audio service: turns the learner's recorded microphone chunks into a timestamped transcript
//! and delivery metrics (pace, filler words, long pauses) plus a waveform for replay.
//!
//! Stateless. Called by the Go worker over internal HTTP; reads files from the shared storage dir.

mod decode;
mod metrics;
mod speakers;
mod pitch;
mod transcribe;

use std::{net::SocketAddr, path::PathBuf, sync::Arc};

use axum::{
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};

use crate::transcribe::Transcriber;

#[derive(Clone)]
struct AppState {
    storage_dir: PathBuf,
    transcriber: Arc<dyn Transcriber>,
}

#[derive(Deserialize)]
pub struct AnalyzeRequest {
    /// Language spoken; Ingleis sessions are English ("en"). "es" is accepted for completeness.
    #[serde(default = "default_language")]
    pub language: String,
    /// One entry per recording segment (each reconnection starts a new one).
    pub segments: Vec<SegmentIn>,
    /// Timeline ranges where the tutor was speaking. Without headphones the mic also hears the
    /// tutor; words that fall inside these ranges are dropped before metrics.
    #[serde(default)]
    pub exclude: Vec<Range>,
}

#[derive(Deserialize, Clone, Copy)]
pub struct Range {
    pub start_ms: u64,
    pub end_ms: u64,
}

fn default_language() -> String {
    "en".into()
}

#[derive(Deserialize)]
pub struct SegmentIn {
    /// Active session time (ms) when this segment started.
    pub start_ms: u64,
    /// Storage keys of the chunks, in order. Concatenated they form one media file.
    pub files: Vec<String>,
}

#[derive(Serialize)]
pub struct AnalyzeResponse {
    pub duration_ms: u64,
    pub words: Vec<metrics::Word>,
    pub segments: Vec<metrics::TextSegment>,
    pub metrics: metrics::Delivery,
    /// Peak level per 100 ms of timeline, 0-255.
    pub waveform: Vec<u8>,
    pub transcriber: String,
    /// Words dropped because they fell inside a tutor range.
    pub echo_words: usize,
}

struct ApiError(StatusCode, String, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(serde_json::json!({"code": self.1, "message": self.2}))).into_response()
    }
}

async fn health(State(st): State<AppState>) -> Json<serde_json::Value> {
    Json(serde_json::json!({"ok": true, "transcriber": st.transcriber.name()}))
}

async fn analyze(
    State(st): State<AppState>,
    Json(req): Json<AnalyzeRequest>,
) -> Result<Json<AnalyzeResponse>, ApiError> {
    if req.language != "es" && req.language != "en" {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "bad_language".into(), req.language));
    }
    let st2 = st.clone();
    // CPU-heavy: decode + transcription run off the async runtime.
    let res = tokio::task::spawn_blocking(move || run_analysis(&st2, req))
        .await
        .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, "panic".into(), e.to_string()))?;
    res.map(Json)
}

#[derive(Deserialize)]
pub struct ClipRequest {
    /// Storage keys of one segment's chunks, in order.
    pub files: Vec<String>,
    /// Where the clip starts inside that segment, and how long it lasts.
    pub offset_ms: u64,
    pub duration_ms: u64,
}

const MAX_CLIP_MS: u64 = 15_000;

/// A short piece of the learner's own recording, as 16 kHz mono WAV (plays on every browser),
/// so review can replay what they actually said.
async fn clip(State(st): State<AppState>, Json(req): Json<ClipRequest>) -> Result<Response, ApiError> {
    let res = tokio::task::spawn_blocking(move || run_clip(&st, req))
        .await
        .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, "panic".into(), e.to_string()))??;
    Ok(([(axum::http::header::CONTENT_TYPE, "audio/wav")], res).into_response())
}

fn run_clip(st: &AppState, req: ClipRequest) -> Result<Vec<u8>, ApiError> {
    if let [key] = req.files.as_slice() {
        // One whole file (an uploaded meeting): decode just the piece, by path (MP4 needs seeking).
        let path = safe_join(&st.storage_dir, key)
            .ok_or_else(|| ApiError(StatusCode::BAD_REQUEST, "bad_key".into(), key.clone()))?;
        if !path.is_file() {
            return Err(ApiError(StatusCode::NOT_FOUND, "missing_file".into(), key.clone()));
        }
        let samples = decode::file_to_pcm16k(&path, Some((req.offset_ms, req.duration_ms.min(MAX_CLIP_MS))))
            .map_err(|e| ApiError(StatusCode::UNPROCESSABLE_ENTITY, "decode_failed".into(), e.to_string()))?;
        return Ok(wav(&samples));
    }
    let mut media = Vec::new();
    for key in &req.files {
        let path = safe_join(&st.storage_dir, key)
            .ok_or_else(|| ApiError(StatusCode::BAD_REQUEST, "bad_key".into(), key.clone()))?;
        let bytes = std::fs::read(&path)
            .map_err(|e| ApiError(StatusCode::NOT_FOUND, "missing_file".into(), format!("{key}: {e}")))?;
        media.extend_from_slice(&bytes);
    }
    if media.is_empty() {
        return Err(ApiError(StatusCode::NOT_FOUND, "missing_file".into(), "no audio".into()));
    }
    let samples = decode::to_pcm16k(&media)
        .map_err(|e| ApiError(StatusCode::UNPROCESSABLE_ENTITY, "decode_failed".into(), e.to_string()))?;
    Ok(wav(slice_ms(&samples, req.offset_ms, req.duration_ms.min(MAX_CLIP_MS))))
}

fn slice_ms(samples: &[f32], offset_ms: u64, duration_ms: u64) -> &[f32] {
    let per_ms = decode::SAMPLE_RATE as u64 / 1000;
    let a = ((offset_ms * per_ms) as usize).min(samples.len());
    let b = (a + (duration_ms * per_ms) as usize).min(samples.len());
    &samples[a..b]
}

/// 16-bit PCM WAV.
fn wav(samples: &[f32]) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let rate = decode::SAMPLE_RATE;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&(rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for s in samples {
        out.extend_from_slice(&((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes());
    }
    out
}

#[derive(Deserialize)]
pub struct MeetingRequest {
    #[serde(default = "default_language")]
    pub language: String,
    /// Storage key of the uploaded recording (any format ffmpeg reads, video included).
    pub file: String,
    /// The learner's own practice recordings, to guess which voice is theirs. Optional.
    #[serde(default)]
    pub practice: Vec<SegmentIn>,
    /// Tutor ranges inside the practice timeline (not the learner's voice).
    #[serde(default)]
    pub practice_exclude: Vec<Range>,
}

#[derive(Serialize)]
pub struct MeetingResponse {
    pub duration_ms: u64,
    pub transcriber: String,
    #[serde(flatten)]
    pub diarization: speakers::Diarization,
}

/// Longest meeting accepted (decoded audio is held in memory: ~230 MB per hour).
const MAX_MEETING_MS: u64 = 2 * 60 * 60 * 1000;
/// Enough of the learner's practice voice for a stable print.
const PRACTICE_MS: u64 = 5 * 60 * 1000;

/// An uploaded meeting: transcript with word timings, split into lines and voices, plus a guess
/// of which voice is the learner's. Slow (Whisper over the whole recording).
async fn meeting(
    State(st): State<AppState>,
    Json(req): Json<MeetingRequest>,
) -> Result<Json<MeetingResponse>, ApiError> {
    if req.language != "es" && req.language != "en" {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "bad_language".into(), req.language));
    }
    let res = tokio::task::spawn_blocking(move || run_meeting(&st, req))
        .await
        .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, "panic".into(), e.to_string()))?;
    res.map(Json)
}

fn read_key(st: &AppState, key: &str) -> Result<Vec<u8>, ApiError> {
    let path = safe_join(&st.storage_dir, key).ok_or_else(|| ApiError(StatusCode::BAD_REQUEST, "bad_key".into(), key.to_string()))?;
    std::fs::read(&path).map_err(|e| ApiError(StatusCode::NOT_FOUND, "missing_file".into(), format!("{key}: {e}")))
}

fn run_meeting(st: &AppState, req: MeetingRequest) -> Result<MeetingResponse, ApiError> {
    let path = safe_join(&st.storage_dir, &req.file)
        .ok_or_else(|| ApiError(StatusCode::BAD_REQUEST, "bad_key".into(), req.file.clone()))?;
    if !path.is_file() {
        return Err(ApiError(StatusCode::NOT_FOUND, "missing_file".into(), req.file.clone()));
    }
    let samples = decode::file_to_pcm16k(&path, None)
        .map_err(|e| ApiError(StatusCode::UNPROCESSABLE_ENTITY, "decode_failed".into(), e.to_string()))?;
    let duration_ms = samples.len() as u64 * 1000 / decode::SAMPLE_RATE as u64;
    if duration_ms > MAX_MEETING_MS {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "too_long".into(), format!("{duration_ms} ms")));
    }
    let (words, segs) = st
        .transcriber
        .transcribe(&samples, &req.language)
        .map_err(|e| ApiError(StatusCode::SERVICE_UNAVAILABLE, "transcribe_failed".into(), e.to_string()))?;
    let starts: Vec<u64> = segs.iter().map(|s| s.start_ms).collect();
    let lines = speakers::lines_from_words(&words, &starts);
    let frames = speakers::frames(&samples);
    drop(samples);

    // The learner's practice voice, without the tutor's ranges, up to a few minutes.
    let mut practice = Vec::new();
    for seg in &req.practice {
        if practice.len() as u64 * 10 >= PRACTICE_MS {
            break;
        }
        let mut media = Vec::new();
        for key in &seg.files {
            // A missing practice file only weakens the guess; it never fails the meeting.
            if let Ok(b) = read_key(st, key) {
                media.extend_from_slice(&b);
            }
        }
        let Ok(s) = decode::to_pcm16k(&media) else { continue };
        for (i, mut f) in speakers::frames(&s).into_iter().enumerate() {
            let t = seg.start_ms + i as u64 * 10;
            if req.practice_exclude.iter().any(|r| t >= r.start_ms && t < r.end_ms) {
                f.voiced = false;
            }
            practice.push(f);
        }
    }
    let diarization = speakers::diarize(&frames, lines, &practice);
    Ok(MeetingResponse { duration_ms, transcriber: st.transcriber.name().to_string(), diarization })
}

#[derive(Deserialize)]
pub struct MetricsRequest {
    #[serde(default = "default_language")]
    pub language: String,
    pub words: Vec<metrics::Word>,
}

/// Delivery metrics for words already transcribed (the learner's lines of a meeting).
async fn delivery_metrics(Json(req): Json<MetricsRequest>) -> Json<metrics::Delivery> {
    Json(metrics::delivery(&req.words, &req.language))
}

#[derive(Deserialize)]
pub struct PronounceRequest {
    /// Storage key of one short recording (a sentence, up to ~20 s).
    pub file: String,
    #[serde(default = "default_language")]
    pub language: String,
}

#[derive(Serialize)]
pub struct PronounceResponse {
    pub duration_ms: u64,
    /// Transcribed without any prompt, so unclear words come out as what they sounded like.
    pub words: Vec<metrics::Word>,
    /// F0 in Hz every `hop_ms`, 0 where unvoiced.
    pub pitch_hz: Vec<f32>,
    pub hop_ms: u64,
    pub transcriber: String,
}

const MAX_PRONOUNCE_MS: u64 = 20_000;

/// One sentence for shadowing / pronunciation: words with confidence and timings, plus the pitch
/// track. The API compares it with the model sentence (and the model audio's own analysis).
async fn pronounce(
    State(st): State<AppState>,
    Json(req): Json<PronounceRequest>,
) -> Result<Json<PronounceResponse>, ApiError> {
    if req.language != "es" && req.language != "en" {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "bad_language".into(), req.language));
    }
    tokio::task::spawn_blocking(move || run_pronounce(&st, req))
        .await
        .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, "panic".into(), e.to_string()))?
        .map(Json)
}

fn run_pronounce(st: &AppState, req: PronounceRequest) -> Result<PronounceResponse, ApiError> {
    let path = safe_join(&st.storage_dir, &req.file)
        .ok_or_else(|| ApiError(StatusCode::BAD_REQUEST, "bad_key".into(), req.file.clone()))?;
    let media = std::fs::read(&path)
        .map_err(|e| ApiError(StatusCode::NOT_FOUND, "missing_file".into(), format!("{}: {e}", req.file)))?;
    let samples = decode::to_pcm16k(&media)
        .map_err(|e| ApiError(StatusCode::UNPROCESSABLE_ENTITY, "decode_failed".into(), e.to_string()))?;
    let samples = slice_ms(&samples, 0, MAX_PRONOUNCE_MS);
    let (words, _) = st
        .transcriber
        .transcribe_prompted(samples, &req.language, None)
        .map_err(|e| ApiError(StatusCode::SERVICE_UNAVAILABLE, "transcribe_failed".into(), e.to_string()))?;
    let pitch_hz = pitch::track(samples).into_iter().map(|v| (v * 10.0).round() / 10.0).collect();
    Ok(PronounceResponse {
        duration_ms: samples.len() as u64 * 1000 / decode::SAMPLE_RATE as u64,
        words,
        pitch_hz,
        hop_ms: pitch::HOP_MS,
        transcriber: st.transcriber.name().to_string(),
    })
}

fn run_analysis(st: &AppState, req: AnalyzeRequest) -> Result<AnalyzeResponse, ApiError> {
    let mut words = Vec::new();
    let mut segments = Vec::new();
    let mut timeline: Vec<(u64, Vec<f32>)> = Vec::new();
    for seg in &req.segments {
        let mut media = Vec::new();
        for key in &seg.files {
            let path = safe_join(&st.storage_dir, key)
                .ok_or_else(|| ApiError(StatusCode::BAD_REQUEST, "bad_key".into(), key.clone()))?;
            let bytes = std::fs::read(&path)
                .map_err(|e| ApiError(StatusCode::NOT_FOUND, "missing_file".into(), format!("{key}: {e}")))?;
            media.extend_from_slice(&bytes);
        }
        if media.is_empty() {
            continue;
        }
        let samples = decode::to_pcm16k(&media)
            .map_err(|e| ApiError(StatusCode::UNPROCESSABLE_ENTITY, "decode_failed".into(), e.to_string()))?;
        let (w, s) = st
            .transcriber
            .transcribe(&samples, &req.language)
            .map_err(|e| ApiError(StatusCode::SERVICE_UNAVAILABLE, "transcribe_failed".into(), e.to_string()))?;
        words.extend(w.into_iter().map(|x| x.offset(seg.start_ms)));
        segments.extend(s.into_iter().map(|x| x.offset(seg.start_ms)));
        timeline.push((seg.start_ms, samples));
    }
    let duration_ms = timeline
        .iter()
        .map(|(start, s)| start + (s.len() as u64 * 1000 / decode::SAMPLE_RATE as u64))
        .max()
        .unwrap_or(0);
    let before = words.len();
    words.retain(|w| !excluded(w, &req.exclude));
    let echo_words = before - words.len();
    let delivery = metrics::delivery(&words, &req.language);
    let waveform = metrics::waveform(&timeline, duration_ms);
    Ok(AnalyzeResponse {
        duration_ms,
        words,
        segments,
        metrics: delivery,
        waveform,
        transcriber: st.transcriber.name().to_string(),
        echo_words,
    })
}

/// A word whose middle falls inside a tutor range is the tutor heard through the speaker.
fn excluded(w: &metrics::Word, ranges: &[Range]) -> bool {
    let mid = (w.start_ms + w.end_ms) / 2;
    ranges.iter().any(|r| mid >= r.start_ms && mid < r.end_ms)
}

/// Joins a storage key under the root, refusing anything that escapes it.
fn safe_join(root: &PathBuf, key: &str) -> Option<PathBuf> {
    if key.is_empty() || key.starts_with('/') || key.split('/').any(|p| p == ".." || p.is_empty()) {
        return None;
    }
    Some(root.join(key))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt().with_env_filter(
        tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
    ).init();
    let storage_dir = PathBuf::from(std::env::var("STORAGE_DIR").unwrap_or_else(|_| "./data".into()));
    let transcriber = transcribe::from_env()?;
    tracing::info!(transcriber = transcriber.name(), "audio service starting");
    let state = AppState { storage_dir, transcriber };
    let app = Router::new()
        .route("/health", get(health))
        .route("/v1/analyze", post(analyze))
        .route("/v1/clip", post(clip))
        .route("/v1/meeting", post(meeting))
        .route("/v1/metrics", post(delivery_metrics))
}

#[derive(Deserialize)]
        .route("/v1/pronounce", post(pronounce))
        .with_state(state);
    let addr: SocketAddr = std::env::var("BIND").unwrap_or_else(|_| "0.0.0.0:8090".into()).parse()?;
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_words_inside_tutor_ranges() {
        let w = |s, e| metrics::Word { text: "x".into(), start_ms: s, end_ms: e, prob: 1.0 };
        let r = [Range { start_ms: 1000, end_ms: 2000 }];
        assert!(excluded(&w(1100, 1300), &r));
        assert!(!excluded(&w(2000, 2400), &r));
        assert!(excluded(&w(800, 1400), &r)); // middle at 1100
        assert!(!excluded(&w(500, 900), &[]));
    }

    #[test]
    fn clip_is_a_valid_wav_slice() {
        let samples = vec![0.5f32; 16_000 * 3];
        let part = slice_ms(&samples, 1000, 1500);
        assert_eq!(part.len(), 24_000);
        assert_eq!(slice_ms(&samples, 5000, 1000).len(), 0);
        let w = wav(part);
        assert_eq!(&w[0..4], b"RIFF");
        assert_eq!(w.len(), 44 + 48_000);
    }

    #[test]
    fn safe_join_rejects_escapes() {
        let root = PathBuf::from("/data");
        assert!(safe_join(&root, "users/a/x.webm").is_some());
        assert!(safe_join(&root, "../etc/passwd").is_none());
        assert!(safe_join(&root, "/etc/passwd").is_none());
        assert!(safe_join(&root, "users//x").is_none());
    }
}
