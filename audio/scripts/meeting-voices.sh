#!/usr/bin/env sh
# Makes four test voices (espeak-ng) for the speaker-separation check in src/speakers.rs:
#   sh scripts/meeting-voices.sh /tmp/mt
#   MEETING_RAW=/tmp/mt cargo test --release real_voices -- --ignored --nocapture
set -eu
out="${1:-/tmp/mt}"
mkdir -p "$out"
text="So yesterday we deployed the new version of the payment service and everything looked fine at first. Then around noon we started to see timeouts in the checkout flow, mostly for customers in Europe. I think the problem is the connection pool, we reduced it last week and nobody noticed. Can we roll back first and investigate later, or do you want to keep it running? Honestly I would prefer to roll back, because the error rate is above two percent. Okay, but we need to tell the product team before we do anything. I can write the message, just give me five minutes to check the numbers. The dashboard shows that latency doubled after the deploy, which matches the alerts. Let me share my screen so everybody can see the graph. What about the database? Did anybody check the slow query log? Then it is probably the pool. Let's increase it again and watch for an hour."
i=0
for pair in x:en-us+f2 y:en-us+m3 z:en-us+f4 w:en-us+m1; do
  name="${pair%%:*}"; voice="${pair#*:}"
  espeak-ng -v "$voice" -s $((150 + 10 * i)) -w "$out/$name.wav" "$text $text $text"
  ffmpeg -loglevel error -y -i "$out/$name.wav" -ac 1 -ar 16000 -f f32le "$out/$name.raw"
  i=$((i + 1))
done
# The learner's voice through a different microphone (band-limited, louder mids, quieter).
ffmpeg -loglevel error -y -i "$out/w.wav" -af "highpass=f=200,lowpass=f=3800,equalizer=f=1000:t=q:w=1:g=6,volume=0.5" -ac 1 -ar 16000 -f f32le "$out/p.raw"
echo "Voices in $out"
