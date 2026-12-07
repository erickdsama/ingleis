//! Pitch (F0) track for intonation feedback in shadowing: one value per 10 ms, in Hz, 0 where the
//! frame is silent or unvoiced. YIN (de Cheveigné & Kawahara 2002) without the parabolic step:
//! good enough to compare the shape of two sentences, which is all shadowing needs.

use crate::decode::SAMPLE_RATE;

pub const HOP_MS: u64 = 10;
const FRAME: usize = 640; // 40 ms at 16 kHz: two periods of the lowest pitch we look for
const MIN_HZ: f32 = 70.0;
const MAX_HZ: f32 = 400.0;
const THRESHOLD: f32 = 0.15;
const SILENCE_RMS: f32 = 0.01;

pub fn track(samples: &[f32]) -> Vec<f32> {
    let hop = (SAMPLE_RATE as u64 * HOP_MS / 1000) as usize;
    let min_lag = (SAMPLE_RATE as f32 / MAX_HZ) as usize;
    let max_lag = (SAMPLE_RATE as f32 / MIN_HZ) as usize;
    let mut out = Vec::with_capacity(samples.len() / hop + 1);
    let mut diff = vec![0f32; max_lag + 1];
    let mut start = 0;
    while start < samples.len() {
        let end = (start + FRAME + max_lag).min(samples.len());
        let frame = &samples[start..end];
        out.push(frame_pitch(frame, min_lag, max_lag, &mut diff));
        start += hop;
    }
    out
}

fn frame_pitch(x: &[f32], min_lag: usize, max_lag: usize, d: &mut [f32]) -> f32 {
    if x.len() < FRAME + max_lag {
        return 0.0;
    }
    let w = &x[..FRAME];
    let rms = (w.iter().map(|s| s * s).sum::<f32>() / FRAME as f32).sqrt();
    if rms < SILENCE_RMS {
        return 0.0;
    }
    // Difference function and its cumulative mean normalization.
    d[0] = 1.0;
    let mut running = 0f32;
    for tau in 1..=max_lag {
        let mut s = 0f32;
        for j in 0..FRAME {
            let v = x[j] - x[j + tau];
            s += v * v;
        }
        running += s;
        d[tau] = if running > 0.0 { s * tau as f32 / running } else { 1.0 };
    }
    // First dip under the threshold, followed down to its local minimum.
    let mut tau = min_lag;
    while tau <= max_lag {
        if d[tau] < THRESHOLD {
            while tau < max_lag && d[tau + 1] < d[tau] {
                tau += 1;
            }
            return SAMPLE_RATE as f32 / tau as f32;
        }
        tau += 1;
    }
    0.0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(hz: f32, ms: usize) -> Vec<f32> {
        let n = SAMPLE_RATE as usize * ms / 1000;
        (0..n).map(|i| 0.3 * (2.0 * std::f32::consts::PI * hz * i as f32 / SAMPLE_RATE as f32).sin()).collect()
    }

    #[test]
    fn finds_a_steady_tone() {
        let p = track(&tone(200.0, 500));
        let voiced: Vec<f32> = p.iter().copied().filter(|v| *v > 0.0).collect();
        assert!(voiced.len() > 20);
        for v in voiced {
            assert!((v - 200.0).abs() < 6.0, "{v}");
        }
    }

    #[test]
    fn silence_is_unvoiced() {
        assert!(track(&vec![0f32; 8000]).iter().all(|v| *v == 0.0));
    }

    #[test]
    fn follows_a_rise() {
        let mut s = tone(150.0, 300);
        s.extend(tone(250.0, 300));
        let p = track(&s);
        let first = p.iter().copied().find(|v| *v > 0.0).unwrap();
        let late = p[p.len() - 10];
        assert!(first < 160.0 && late > 235.0, "{first} {late}");
    }
}
