#!/bin/sh
# Downloads the Whisper model on first start (into the mounted ./audio/models), then runs.
set -eu
if [ ! -f "$WHISPER_MODEL" ] && [ -n "${WHISPER_DOWNLOAD:-}" ]; then
  url="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${WHISPER_DOWNLOAD}.bin"
  echo "Whisper model not found; downloading $url (one time)"
  mkdir -p "$(dirname "$WHISPER_MODEL")"
  if curl -L --fail -o "$WHISPER_MODEL.part" "$url"; then
    mv "$WHISPER_MODEL.part" "$WHISPER_MODEL"
  else
    echo "Download failed; using the fake transcriber"
    rm -f "$WHISPER_MODEL.part"
  fi
fi
exec ingleis-audio
