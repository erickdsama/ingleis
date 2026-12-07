//! "Who spoke when" for an uploaded meeting, and which voice is probably the learner's.
//!
//! Deliberately small and dependency free: per line of transcript we compute a voice print from
//! MFCCs (timbre) and pitch, cluster the lines into voices, and compare each voice with the
//! learner's own practice recordings. It is not a neural speaker model, so the app always asks the
//! learner to confirm (by listening to a sample of each voice) before anything is evaluated.
//!
//! Two different prints are used on purpose:
//! - Clustering (same recording, same channel): MFCC means + spreads + pitch.
//! - Matching against practice recordings (different microphone): only MFCC spreads and pitch,
//!   because a different microphone shifts MFCC means (a constant offset in the cepstrum) but
//!   leaves their spread and the voice's pitch mostly alone.

use serde::Serialize;

use crate::decode::SAMPLE_RATE;
use crate::metrics::Word;

const FRAME: usize = 400; // 25 ms
const HOP: usize = 160; // 10 ms
const NFFT: usize = 512;
const NMEL: usize = 26;
const NCEP: usize = 19; // c1..c19 (c0 is loudness, not voice)
const HOP_MS: u64 = 10;

/// Words further apart than this start a new line (people rarely pause this long mid-sentence,
/// and a new speaker usually starts after a gap).
pub const LINE_GAP_MS: u64 = 700;
/// Lines at least this long take part in clustering; shorter ones are assigned afterwards.
const ANCHOR_MS: u64 = 1_500;
const MAX_ANCHORS: usize = 600;
const MAX_SPEAKERS: usize = 8;
/// Below this average-linkage distance (scaled prints) two groups are never two people. One
/// voice alone stays under ~0.23 and different espeak voices of the same sex are ~0.4 apart.
/// Tuned on synthetic and espeak voices (tests below); the learner confirms the result anyway.
const MIN_SPLIT: f32 = 0.32;
/// Voices with less than this share of the talking are folded into the nearest bigger one.
const MIN_SHARE: f32 = 0.03;

#[derive(Debug, Clone, Copy)]
pub struct Frame {
    pub energy: f32,
    pub voiced: bool,
    /// Log pitch (Hz), when the frame has a clear one.
    pub logf0: Option<f32>,
    pub mfcc: [f32; NCEP],
}

pub fn frames(samples: &[f32]) -> Vec<Frame> {
    if samples.len() < FRAME {
        return vec![];
    }
    let n = (samples.len() - FRAME) / HOP + 1;
    let window: Vec<f32> = (0..FRAME)
        .map(|i| 0.54 - 0.46 * (2.0 * std::f32::consts::PI * i as f32 / (FRAME - 1) as f32).cos())
        .collect();
    let mel = mel_bank();
    let dct = dct_matrix();
    let mut out = Vec::with_capacity(n);
    let mut re = vec![0f32; NFFT];
    let mut im = vec![0f32; NFFT];
    for f in 0..n {
        let x = &samples[f * HOP..f * HOP + FRAME];
        let energy = (x.iter().map(|s| s * s).sum::<f32>() / FRAME as f32).sqrt();
        re.iter_mut().for_each(|v| *v = 0.0);
        im.iter_mut().for_each(|v| *v = 0.0);
        let mut prev = 0.0;
        for i in 0..FRAME {
            re[i] = (x[i] - 0.97 * prev) * window[i];
            prev = x[i];
        }
        fft(&mut re, &mut im);
        let power: Vec<f32> = (0..=NFFT / 2).map(|k| re[k] * re[k] + im[k] * im[k]).collect();
        let logmel: Vec<f32> = mel
            .iter()
            .map(|filt| (filt.iter().map(|&(k, w)| power[k] * w).sum::<f32>() + 1e-10).ln())
            .collect();
        let mut mfcc = [0f32; NCEP];
        for (c, row) in dct.iter().enumerate() {
            mfcc[c] = row.iter().zip(&logmel).map(|(a, b)| a * b).sum();
        }
        out.push(Frame { energy, voiced: false, logf0: None, mfcc });
    }
    // Voiced = clearly above this recording's noise floor.
    let mut e: Vec<f32> = out.iter().map(|f| f.energy).collect();
    e.sort_by(|a, b| a.total_cmp(b));
    let floor = e[e.len() / 10].max(1e-4);
    let p90 = e[e.len() * 9 / 10];
    let thr = (floor * 3.0).min(p90 * 0.3).max(0.004);
    for (i, fr) in out.iter_mut().enumerate() {
        fr.voiced = fr.energy > thr;
        // Pitch every 3rd voiced frame is plenty and keeps an hour of audio fast.
        if fr.voiced && i % 3 == 0 {
            fr.logf0 = pitch(&samples[i * HOP..(i * HOP + 640).min(samples.len())]).map(|hz| hz.ln());
        }
    }
    out
}

/// Pitch by normalized autocorrelation on a 2x downsampled frame, 70-400 Hz.
fn pitch(x: &[f32]) -> Option<f32> {
    let d: Vec<f32> = x.chunks(2).map(|c| c.iter().sum::<f32>() / c.len() as f32).collect();
    let sr = SAMPLE_RATE as f32 / 2.0;
    let (lo, hi) = ((sr / 400.0) as usize, (sr / 70.0) as usize);
    if d.len() < hi * 2 {
        return None;
    }
    let mean = d.iter().sum::<f32>() / d.len() as f32;
    let d: Vec<f32> = d.iter().map(|v| v - mean).collect();
    let e0: f32 = d.iter().map(|v| v * v).sum();
    if e0 <= 1e-8 {
        return None;
    }
    let mut rs = Vec::with_capacity(hi - lo + 1);
    for lag in lo..=hi {
        let n = d.len() - lag;
        let (mut num, mut ea, mut eb) = (0f32, 0f32, 0f32);
        for i in 0..n {
            num += d[i] * d[i + lag];
            ea += d[i] * d[i];
            eb += d[i + lag] * d[i + lag];
        }
        rs.push(num / (ea * eb).sqrt().max(1e-9));
    }
    let top = rs.iter().cloned().fold(0f32, f32::max);
    if top <= 0.5 {
        return None;
    }
    // The first strong peak, not the strongest: multiples of the period score almost as high.
    let k = (0..rs.len())
        .find(|&k| rs[k] >= top * 0.9 && (k + 1 >= rs.len() || rs[k] >= rs[k + 1]) && (k == 0 || rs[k] >= rs[k - 1]))
        .unwrap_or(0);
    Some(sr / (lo + k) as f32)
}

fn hz_to_mel(hz: f32) -> f32 {
    2595.0 * (1.0 + hz / 700.0).log10()
}

fn mel_to_hz(m: f32) -> f32 {
    700.0 * (10f32.powf(m / 2595.0) - 1.0)
}

fn mel_bank() -> Vec<Vec<(usize, f32)>> {
    let (lo, hi) = (hz_to_mel(80.0), hz_to_mel(7600.0));
    let pts: Vec<f32> = (0..NMEL + 2)
        .map(|i| mel_to_hz(lo + (hi - lo) * i as f32 / (NMEL + 1) as f32) * NFFT as f32 / SAMPLE_RATE as f32)
        .collect();
    (0..NMEL)
        .map(|m| {
            let (a, b, c) = (pts[m], pts[m + 1], pts[m + 2]);
            (a.floor() as usize..=(c.ceil() as usize).min(NFFT / 2))
                .filter_map(|k| {
                    let k_f = k as f32;
                    let w = if k_f <= b { (k_f - a) / (b - a) } else { (c - k_f) / (c - b) };
                    (w > 0.0).then_some((k, w))
                })
                .collect()
        })
        .collect()
}

fn dct_matrix() -> Vec<Vec<f32>> {
    (1..=NCEP)
        .map(|c| {
            (0..NMEL)
                .map(|m| (std::f32::consts::PI * c as f32 * (m as f32 + 0.5) / NMEL as f32).cos())
                .collect()
        })
        .collect()
}

/// In-place iterative radix-2 FFT (length must be a power of two).
fn fft(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = -2.0 * std::f32::consts::PI / len as f32;
        for start in (0..n).step_by(len) {
            for k in 0..len / 2 {
                let (s, c) = (ang * k as f32).sin_cos();
                let (a, b) = (start + k, start + k + len / 2);
                let (tr, ti) = (re[b] * c - im[b] * s, re[b] * s + im[b] * c);
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
            }
        }
        len <<= 1;
    }
}

/// Voice print of a stretch of frames: (clustering print, cross-microphone print).
fn print(frames: &[Frame]) -> Option<(Vec<f32>, Vec<f32>)> {
    let voiced: Vec<&Frame> = frames.iter().filter(|f| f.voiced).collect();
    if voiced.len() < 30 {
        return None;
    }
    let n = voiced.len() as f32;
    let mut mean = [0f32; NCEP];
    for f in &voiced {
        for c in 0..NCEP {
            mean[c] += f.mfcc[c] / n;
        }
    }
    let mut sd = [0f32; NCEP];
    for f in &voiced {
        for c in 0..NCEP {
            sd[c] += (f.mfcc[c] - mean[c]).powi(2) / n;
        }
    }
    sd.iter_mut().for_each(|v| *v = v.sqrt());
    let mut f0: Vec<f32> = voiced.iter().filter_map(|f| f.logf0).collect();
    let pitch = if f0.len() >= 3 {
        f0.sort_by(|a, b| a.total_cmp(b));
        f0[f0.len() / 2]
    } else {
        f32::NAN // filled with the recording's median later
    };
    let mut cluster: Vec<f32> = mean.to_vec();
    cluster.extend_from_slice(&sd);
    cluster.push(pitch);
    let mut cross: Vec<f32> = sd.to_vec();
    cross.push(pitch);
    Some((cluster, cross))
}

#[derive(Debug, Clone, Serialize)]
pub struct Line {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    pub speaker: usize,
    pub words: Vec<Word>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Speaker {
    pub id: usize,
    pub talk_ms: u64,
    pub lines: usize,
    /// A good stretch to listen to (the longest line, capped by the API).
    pub sample_start_ms: u64,
    pub sample_end_ms: u64,
    pub sample_text: String,
    /// Distance to the learner's practice voice (lower is closer), when there was one.
    pub distance: Option<f32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Diarization {
    pub lines: Vec<Line>,
    pub speakers: Vec<Speaker>,
    /// The voice that sounds most like the learner's practice recordings.
    pub guess: Option<usize>,
    /// The guess stands out clearly from the other voices.
    pub confident: bool,
}

/// Groups words into lines: a new line after a pause or where Whisper started a new segment.
pub fn lines_from_words(words: &[Word], segment_starts: &[u64]) -> Vec<Line> {
    let mut out: Vec<Line> = Vec::new();
    let mut si = 0;
    for w in words {
        let mut crossed = false;
        while si < segment_starts.len() && segment_starts[si] <= w.start_ms {
            si += 1;
            crossed = true;
        }
        let text = w.text.trim();
        match out.last_mut() {
            Some(l) if !crossed && w.start_ms.saturating_sub(l.end_ms) <= LINE_GAP_MS => {
                l.text.push(' ');
                l.text.push_str(text);
                l.end_ms = l.end_ms.max(w.end_ms);
                l.words.push(w.clone());
            }
            _ => out.push(Line {
                start_ms: w.start_ms,
                end_ms: w.end_ms,
                text: text.to_string(),
                speaker: 0,
                words: vec![w.clone()],
            }),
        }
    }
    out
}

fn frames_in(frames: &[Frame], start_ms: u64, end_ms: u64) -> &[Frame] {
    let a = ((start_ms / HOP_MS) as usize).min(frames.len());
    let b = ((end_ms / HOP_MS) as usize).clamp(a, frames.len());
    &frames[a..b]
}

/// Typical spread of one person's median log pitch from line to line (about 2 semitones).
const PITCH_SCALE: f32 = 0.12;

/// Puts prints on a fixed scale, so a distance means the same in every recording: MFCC values are
/// divided by how much each coefficient moves inside a line (pooled over all lines), pitch by
/// PITCH_SCALE. `ncep_means` is how many leading MFCC-mean dimensions the rows have (19 for the
/// clustering print, 0 for the cross-microphone one); the spreads follow, pitch is last.
/// Missing pitch becomes the median pitch first.
fn scale(rows: &mut [Vec<f32>], ncep_means: usize) {
    let Some(dims) = rows.first().map(|r| r.len()) else { return };
    let p = dims - 1;
    let mut f0: Vec<f32> = rows.iter().map(|r| r[p]).filter(|v| v.is_finite()).collect();
    f0.sort_by(|a, b| a.total_cmp(b));
    let med = f0.get(f0.len() / 2).copied().unwrap_or(5.0);
    let spread: Vec<f32> = (0..NCEP)
        .map(|c| (rows.iter().map(|r| r[ncep_means + c]).sum::<f32>() / rows.len() as f32).max(1e-3))
        .collect();
    for r in rows.iter_mut() {
        if !r[p].is_finite() {
            r[p] = med;
        }
        r[p] /= PITCH_SCALE;
        for c in 0..NCEP {
            if ncep_means > 0 {
                r[c] /= spread[c];
            }
            r[ncep_means + c] /= spread[c];
        }
    }
}

/// Pitch is the single most telling cue; weigh it like several MFCC dimensions.
fn weights(dims: usize) -> Vec<f32> {
    let mut w = vec![1f32; dims];
    if let Some(last) = w.last_mut() {
        *last = 4.0;
    }
    let total: f32 = w.iter().sum();
    w.iter().map(|x| x / total).collect()
}

fn dist(a: &[f32], b: &[f32], w: &[f32]) -> f32 {
    a.iter().zip(b).zip(w).map(|((x, y), w)| w * (x - y).powi(2)).sum::<f32>().sqrt()
}

fn centroid(rows: &[&Vec<f32>]) -> Vec<f32> {
    let dims = rows[0].len();
    (0..dims).map(|d| rows.iter().map(|r| r[d]).sum::<f32>() / rows.len() as f32).collect()
}

/// Average-linkage agglomerative clustering; returns a group index per row.
///
/// The whole tree is built, then cut (see below). If no merge is far enough apart to be two
/// people, everything is one voice.
fn cluster(rows: &[Vec<f32>], w: &[f32]) -> Vec<usize> {
    let n = rows.len();
    if n < 2 {
        return vec![0; n];
    }
    let mut size = vec![1f32; n];
    let mut d = vec![vec![0f32; n]; n];
    for i in 0..n {
        for j in i + 1..n {
            let v = dist(&rows[i], &rows[j], w);
            d[i][j] = v;
            d[j][i] = v;
        }
    }
    let mut alive: Vec<usize> = (0..n).collect();
    // merges[m] = (into, from, height) when going from n - m groups to n - m - 1.
    let mut merges: Vec<(usize, usize, f32)> = Vec::with_capacity(n - 1);
    while alive.len() > 1 {
        let mut best = (f32::MAX, 0, 0);
        for (ai, &a) in alive.iter().enumerate() {
            for &b in &alive[ai + 1..] {
                if d[a][b] < best.0 {
                    best = (d[a][b], a, b);
                }
            }
        }
        let (h, a, b) = best;
        for &c in &alive {
            if c != a && c != b {
                let v = (d[a][c] * size[a] + d[b][c] * size[b]) / (size[a] + size[b]);
                d[a][c] = v;
                d[c][a] = v;
            }
        }
        size[a] += size[b];
        alive.retain(|&x| x != b);
        merges.push((a, b, h));
    }
    // Height of the merge that takes k groups down to k - 1. Cut at the most voices whose last
    // merge was still far apart: splitting one person in two only costs a second tap in the app
    // (the learner can pick several voices), while mixing two people would grade someone else.
    let height = |k: usize| merges[n - k].2;
    let k = (2..=MAX_SPEAKERS.min(n)).rev().find(|&c| height(c) >= MIN_SPLIT).unwrap_or(1);
    tracing::debug!(voices = k, heights = ?(2..=MAX_SPEAKERS.min(n)).map(height).collect::<Vec<_>>(), "voice tree cut");
    // Replay the first n - k merges.
    let mut parent: Vec<usize> = (0..n).collect();
    for &(a, b, _) in &merges[..n - k] {
        parent[b] = a;
    }
    let root = |mut i: usize| {
        while parent[i] != i {
            i = parent[i];
        }
        i
    };
    let roots: Vec<usize> = (0..n).map(root).collect();
    let mut ids: Vec<usize> = roots.clone();
    ids.sort_unstable();
    ids.dedup();
    roots.iter().map(|r| ids.binary_search(r).unwrap()).collect()
}

/// Splits the meeting into voices. `practice` are frames of the learner's own practice audio
/// (empty if they have none yet).
pub fn diarize(frames: &[Frame], mut lines: Vec<Line>, practice: &[Frame]) -> Diarization {
    let prints: Vec<Option<(Vec<f32>, Vec<f32>)>> =
        lines.iter().map(|l| print(frames_in(frames, l.start_ms, l.end_ms))).collect();
    let usable: Vec<usize> = (0..lines.len()).filter(|&i| prints[i].is_some()).collect();
    if usable.is_empty() {
        return finish(lines, 1, None);
    }
    let mut cl: Vec<Vec<f32>> = usable.iter().map(|&i| prints[i].as_ref().unwrap().0.clone()).collect();
    scale(&mut cl, NCEP);
    let w = weights(cl[0].len());

    // Cluster the longest lines, then give every line the nearest voice.
    let mut anchors: Vec<usize> = (0..usable.len())
        .filter(|&k| lines[usable[k]].end_ms - lines[usable[k]].start_ms >= ANCHOR_MS)
        .collect();
    if anchors.len() < 2 {
        anchors = (0..usable.len()).collect();
    }
    anchors.sort_by_key(|&k| std::cmp::Reverse(lines[usable[k]].end_ms - lines[usable[k]].start_ms));
    anchors.truncate(MAX_ANCHORS);
    let anchor_rows: Vec<Vec<f32>> = anchors.iter().map(|&k| cl[k].clone()).collect();
    let groups = cluster(&anchor_rows, &w);
    let k = groups.iter().max().map_or(1, |m| m + 1);
    let mut cents: Vec<Vec<f32>> = (0..k)
        .map(|g| centroid(&anchor_rows.iter().zip(&groups).filter(|(_, x)| **x == g).map(|(r, _)| r).collect::<Vec<_>>()))
        .collect();
    let assign = |cents: &[Vec<f32>], lines: &mut [Line]| {
        for (kk, &i) in usable.iter().enumerate() {
            lines[i].speaker = (0..cents.len())
                .min_by(|&a, &b| dist(&cl[kk], &cents[a], &w).total_cmp(&dist(&cl[kk], &cents[b], &w)))
                .unwrap_or(0);
        }
    };
    assign(&cents, &mut lines);
    // Fold voices that barely spoke into the nearest one (usually a cough, laughter or noise).
    loop {
        let total: u64 = lines.iter().map(|l| l.end_ms - l.start_ms).sum::<u64>().max(1);
        let talk: Vec<u64> = (0..cents.len())
            .map(|g| lines.iter().filter(|l| l.speaker == g).map(|l| l.end_ms - l.start_ms).sum())
            .collect();
        let small = (0..cents.len()).filter(|&g| (talk[g] as f32 / total as f32) < MIN_SHARE).min_by_key(|&g| talk[g]);
        match small {
            Some(g) if cents.len() > 1 => {
                cents.remove(g);
                assign(&cents, &mut lines);
            }
            _ => break,
        }
    }
    // Lines too short for a print take the voice of the closest line in time.
    let printed: Vec<(u64, usize)> = usable.iter().map(|&i| (lines[i].start_ms, lines[i].speaker)).collect();
    for i in 0..lines.len() {
        if prints[i].is_none() {
            let t = lines[i].start_ms;
            if let Some(&(_, s)) = printed.iter().min_by_key(|(st, _)| st.abs_diff(t)) {
                lines[i].speaker = s;
            }
        }
    }

    // Compare each voice with the practice recordings, on the cross-microphone print.
    let mut distances: Vec<Option<f32>> = vec![None; cents.len()];
    if let Some((_, practice_print)) = print(practice) {
        let mut rows: Vec<Vec<f32>> = usable.iter().map(|&i| prints[i].as_ref().unwrap().1.clone()).collect();
        rows.push(practice_print);
        scale(&mut rows, 0);
        let me = rows.pop().unwrap();
        let wx = weights(me.len());
        for (g, slot) in distances.iter_mut().enumerate() {
            let mine: Vec<&Vec<f32>> = usable.iter().zip(&rows).filter(|(i, _)| lines[**i].speaker == g).map(|(_, r)| r).collect();
            if !mine.is_empty() {
                *slot = Some(dist(&centroid(&mine), &me, &wx));
            }
        }
    }
    finish(lines, cents.len(), Some(distances))
}

fn finish(mut lines: Vec<Line>, k: usize, distances: Option<Vec<Option<f32>>>) -> Diarization {
    // Voices are numbered by how much they talked.
    let talk = |lines: &[Line], g: usize| -> u64 { lines.iter().filter(|l| l.speaker == g).map(|l| l.end_ms - l.start_ms).sum() };
    let mut order: Vec<usize> = (0..k).filter(|&g| talk(&lines, g) > 0).collect();
    order.sort_by_key(|&g| std::cmp::Reverse(talk(&lines, g)));
    let remap: Vec<usize> = (0..k).map(|g| order.iter().position(|&x| x == g).unwrap_or(0)).collect();
    for l in lines.iter_mut() {
        l.speaker = remap.get(l.speaker).copied().unwrap_or(0);
    }
    let speakers: Vec<Speaker> = order
        .iter()
        .enumerate()
        .map(|(id, &g)| {
            let mine: Vec<&Line> = lines.iter().filter(|l| l.speaker == id).collect();
            let sample = mine.iter().max_by_key(|l| l.end_ms - l.start_ms).unwrap();
            Speaker {
                id,
                talk_ms: talk(&lines, id),
                lines: mine.len(),
                sample_start_ms: sample.start_ms,
                sample_end_ms: sample.end_ms,
                sample_text: sample.text.clone(),
                distance: distances.as_ref().and_then(|d| d.get(g).copied().flatten()),
            }
        })
        .collect();
    let mut ranked: Vec<&Speaker> = speakers.iter().filter(|s| s.distance.is_some()).collect();
    ranked.sort_by(|a, b| a.distance.unwrap().total_cmp(&b.distance.unwrap()));
    let guess = ranked.first().map(|s| s.id);
    // Clear winner: the runner-up is at least 30% further away.
    let confident = match ranked.as_slice() {
        [only] => only.distance.unwrap() < 1.0,
        [a, b, ..] => b.distance.unwrap() > a.distance.unwrap() * 1.3,
        [] => false,
    };
    Diarization { lines, speakers, guess, confident }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A synthetic "voice": a harmonic tone at `f0` shaped by two formants, with a little
    /// vibrato and noise so frames vary like speech does.
    fn voice(f0: f32, formants: (f32, f32), ms: u64, seed: u32) -> Vec<f32> {
        let n = (SAMPLE_RATE as u64 * ms / 1000) as usize;
        let mut rng = seed.wrapping_mul(2654435761);
        (0..n)
            .map(|i| {
                let t = i as f32 / SAMPLE_RATE as f32;
                let f = f0 * (1.0 + 0.03 * (t * 5.0).sin());
                let mut s = 0.0;
                for h in 1..30 {
                    let fh = f * h as f32;
                    if fh > 7000.0 {
                        break;
                    }
                    let g = (-((fh - formants.0) / 250.0).powi(2)).exp() + 0.6 * (-((fh - formants.1) / 350.0).powi(2)).exp() + 0.05;
                    s += g * (2.0 * std::f32::consts::PI * fh * t).sin();
                }
                rng ^= rng << 13;
                rng ^= rng >> 17;
                rng ^= rng << 5;
                let noise = (rng as f32 / u32::MAX as f32 - 0.5) * 0.02;
                // Syllable-like loudness envelope.
                let env = 0.6 + 0.4 * (t * 2.0 * std::f32::consts::PI * 3.0).sin().abs();
                0.1 * s * env + noise
            })
            .collect()
    }

    fn word(t: &str, s: u64, e: u64) -> Word {
        Word { text: t.into(), start_ms: s, end_ms: e, prob: 1.0 }
    }

    #[test]
    fn fft_matches_a_pure_tone() {
        let mut re: Vec<f32> = (0..64).map(|i| (2.0 * std::f32::consts::PI * 4.0 * i as f32 / 64.0).cos()).collect();
        let mut im = vec![0.0; 64];
        fft(&mut re, &mut im);
        let mag: Vec<f32> = re.iter().zip(&im).map(|(a, b)| (a * a + b * b).sqrt()).collect();
        let peak = (0..32).max_by(|&a, &b| mag[a].total_cmp(&mag[b])).unwrap();
        assert_eq!(peak, 4);
    }

    #[test]
    fn pitch_of_a_tone() {
        let x: Vec<f32> = (0..640).map(|i| (2.0 * std::f32::consts::PI * 150.0 * i as f32 / 16000.0).sin()).collect();
        let hz = pitch(&x).unwrap();
        assert!((hz - 150.0).abs() < 8.0, "{hz}");
    }

    #[test]
    fn lines_break_on_gaps_and_segments() {
        let w = [word("Hi", 0, 300), word("there", 350, 700), word("So", 2000, 2200), word("yes", 2250, 2500)];
        let l = lines_from_words(&w, &[0, 2250]);
        assert_eq!(l.iter().map(|x| x.text.as_str()).collect::<Vec<_>>(), ["Hi there", "So", "yes"]);
    }

    /// One person talking alone is one voice, not several.
    #[test]
    fn one_voice_stays_one() {
        let mut audio = Vec::new();
        let mut words = Vec::new();
        for k in 0..12u64 {
            audio.extend(vec![0f32; 16 * 900]);
            let t = audio.len() as u64 / 16;
            let ms = 2000 + (k * 700) % 3000;
            audio.extend(voice(120.0, (520.0, 1500.0), ms, k as u32 + 7));
            words.push(word("blah", t, t + ms));
        }
        let d = diarize(&frames(&audio), lines_from_words(&words, &[]), &[]);
        assert_eq!(d.speakers.len(), 1, "{:?}", d.speakers);
        assert_eq!(d.guess, None);
    }

    /// Three voices take turns; the learner's practice audio is voice B on its own.
    #[test]
    fn separates_voices_and_finds_the_learner() {
        let a = (210.0, (700.0, 1800.0));
        let b = (110.0, (500.0, 1500.0));
        let c = (160.0, (850.0, 2300.0));
        let turns = [(a, 4000), (b, 3000), (c, 2500), (b, 5000), (a, 3000), (c, 4000), (b, 2500), (a, 2600), (b, 3500), (c, 3000)];
        let mut audio = Vec::new();
        let mut words = Vec::new();
        let mut truth = Vec::new();
        let mut t = 0u64;
        // Three rounds, so each voice has several lines like in a real meeting.
        let rounds: Vec<_> = turns.iter().chain(turns.iter()).chain(turns.iter()).collect();
        for (k, ((f0, fm), ms)) in rounds.iter().enumerate() {
            audio.extend(vec![0f32; 16 * 900]); // 900 ms gap between speakers
            t += 900;
            audio.extend(voice(*f0, *fm, *ms, k as u32 + 1));
            words.push(word("blah", t, t + ms));
            truth.push(*f0 as u32);
            t += ms;
        }
        let fr = frames(&audio);
        let lines = lines_from_words(&words, &[]);
        assert_eq!(lines.len(), rounds.len());
        let practice = frames(&voice(112.0, (510.0, 1520.0), 6000, 99));
        let d = diarize(&fr, lines, &practice);
        assert_eq!(d.speakers.len(), 3, "{:?}", d.speakers);
        // Same truth voice -> same speaker id, different -> different.
        for i in 0..truth.len() {
            for j in 0..truth.len() {
                assert_eq!(truth[i] == truth[j], d.lines[i].speaker == d.lines[j].speaker, "lines {i} {j}");
            }
        }
        let learner = d.lines[1].speaker; // the first B turn
        assert_eq!(d.guess, Some(learner));
        assert!(d.confident);
    }
}

/// Speech check, run by hand: `MEETING_RAW=/tmp/mt cargo test --release real_voices -- --ignored --nocapture`
/// with x.raw, y.raw, z.raw, w.raw (16 kHz mono f32, one voice each) in that folder. Builds a
/// meeting from alternating stretches and uses another part of w.raw as the practice audio
/// (or p.raw, the same voice through another microphone). scripts/meeting-voices.sh makes the
/// files with espeak-ng; with its four voices every line lands on the right speaker and the
/// learner is guessed with confidence, also through the filtered "other microphone".
#[cfg(test)]
mod real {
    use super::*;

    fn load(p: &str) -> Vec<f32> {
        std::fs::read(p).unwrap().chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect()
    }

    #[test]
    #[ignore]
    fn real_voices() {
        let dir = std::env::var("MEETING_RAW").unwrap();
        let names = ["x", "y", "z", "w"];
        let src: Vec<Vec<f32>> = names.iter().map(|n| load(&format!("{dir}/{n}.raw"))).collect();
        let mut audio = Vec::new();
        let mut words = Vec::new();
        let mut truth = Vec::new();
        let mut pos = [0usize; 4];
        let order = [0, 3, 1, 3, 2, 0, 3, 1, 0, 3, 2, 3, 1, 0, 3, 2, 1, 3, 0, 2, 3, 1];
        let lens = [5200, 3100, 7400, 2600, 4300, 6100, 3800, 2200, 5600, 4700, 3300];
        for (k, &v) in order.iter().enumerate() {
            let ms = lens[k % lens.len()] as u64;
            let n = 16 * ms as usize;
            if pos[v] + n > src[v].len() / 2 {
                continue;
            }
            audio.extend(vec![0f32; 16 * 900]);
            let t = audio.len() as u64 / 16;
            audio.extend_from_slice(&src[v][pos[v]..pos[v] + n]);
            pos[v] += n;
            words.push(Word { text: names[v].into(), start_ms: t, end_ms: t + ms, prob: 1.0 });
            truth.push(v);
        }
        let fr = frames(&audio);
        // A practice recording from another microphone, when given (p.raw).
        let p = std::fs::read(format!("{dir}/p.raw")).ok().map(|_| load(&format!("{dir}/p.raw")));
        let p = p.as_deref().unwrap_or(&src[3]);
        let practice = frames(&p[p.len() / 2..p.len() / 2 + 16 * 30_000]);
        let d = diarize(&fr, lines_from_words(&words, &[]), &practice);
        for (l, t) in d.lines.iter().zip(&truth) {
            eprintln!("truth {} -> speaker {}", names[*t], l.speaker);
        }
        eprintln!("{:#?}\nguess {:?} confident {}", d.speakers, d.guess, d.confident);
    }
}
