#!/bin/sh
# Ingleis installer: downloads two files (docker-compose.yml and .env) into ~/ingleis, asks for your
# API keys, pulls the prebuilt images and starts the app. No repo clone, nothing to compile.
#
#   curl -fsSL https://raw.githubusercontent.com/erickdsama/ingleis/main/deploy/install.sh | sh
#
# Options (environment variables):
#   INGLEIS_DIR=~/ingleis   where the files go
#   INGLEIS_REF=main        branch or tag to take the files from
#   INGLEIS_YES=1           don't ask anything (fill .env yourself later)
#   INGLEIS_FREE=1|0        free mode (local models on your NVIDIA GPU) on or off without asking;
#                           INGLEIS_FREE=1 also turns it on in an existing install
# Run it again to update: it keeps your .env and your data.
set -eu

DIR="${INGLEIS_DIR:-$HOME/ingleis}"
REF="${INGLEIS_REF:-main}"
BASE="${INGLEIS_BASE:-https://raw.githubusercontent.com/erickdsama/ingleis/$REF/deploy}"

say() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

command -v curl >/dev/null 2>&1 || die "curl is required."
command -v docker >/dev/null 2>&1 || die "Docker is required: https://docs.docker.com/get-docker/"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required (the 'docker compose' command)."
docker info >/dev/null 2>&1 || die "Docker is installed but not running. Start Docker Desktop (or the docker service) and run this again."

mkdir -p "$DIR"
cd "$DIR"
say "Installing Ingleis in $DIR"

curl -fsSL -o docker-compose.yml.new "$BASE/docker-compose.yml" || die "Could not download docker-compose.yml"
mv docker-compose.yml.new docker-compose.yml

# Asks on the terminal even when this script comes through a pipe.
ask() { # ask VAR "question" [secret]
  [ "${INGLEIS_YES:-}" = 1 ] && return 0
  [ -r /dev/tty ] || return 0
  printf '%s' "$2" >/dev/tty
  if [ "${3:-}" = secret ]; then stty -echo </dev/tty 2>/dev/null || true; fi
  IFS= read -r _ans </dev/tty || _ans=""
  if [ "${3:-}" = secret ]; then stty echo </dev/tty 2>/dev/null || true; printf '\n' >/dev/tty; fi
  eval "$1=\$_ans"
}

# Writes KEY=value into .env, replacing the line if it exists. Values are checked first.
set_env() {
  case "$2" in *[!A-Za-z0-9_.:-]*) die "Unexpected characters in $1; edit $DIR/.env by hand." ;; esac
  if grep -q "^$1=" .env; then
    sed "s|^$1=.*|$1=$2|" .env >.env.tmp && mv .env.tmp .env
  else
    printf '%s=%s\n' "$1" "$2" >>.env
  fi
}

# Free mode: with an NVIDIA GPU everything can run locally (Ollama + Whisper + Kokoro), no keys.
# Models are picked by VRAM; see docs/local-mode.md.
gpu_mb=""
if command -v nvidia-smi >/dev/null 2>&1; then
  gpu_mb=$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits 2>/dev/null | head -n1 | tr -dc 0-9)
  gpu_name=$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null | head -n1)
fi
enable_free() {
  if ! docker info 2>/dev/null | grep -qi nvidia; then
    echo "  Docker can't use the GPU yet: install nvidia-container-toolkit and restart Docker"
    echo "  (https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html),"
    echo "  then run this installer again with INGLEIS_FREE=1. Continuing without free mode."
    return 0
  fi
  if [ "$gpu_mb" -ge 22000 ]; then llm=gemma4:26b; stt=medium.en
  elif [ "$gpu_mb" -ge 15000 ]; then llm=gemma4:12b; stt=small.en
  elif [ "$gpu_mb" -ge 11000 ]; then llm=qwen3.5:9b; stt=small.en
  else llm=qwen3.5:4b; stt=base.en; fi
  set_env COMPOSE_PROFILES local
  set_env LOCAL_VOICE true
  set_env LLM_PROVIDER local
  set_env LOCAL_LLM_MODEL "$llm"
  set_env LOCAL_STT_MODEL "$stt"
  free=1
  say "Free mode on: $llm + Whisper $stt + Kokoro on your GPU (first start downloads ~15 GB)"
}
free=0
want_free() { # decides whether to offer/turn on free mode
  [ -n "$gpu_mb" ] || return 1
  [ "${INGLEIS_FREE:-}" = 0 ] && return 1
  if [ "$gpu_mb" -lt 7500 ]; then
    echo "Found $gpu_name with $((gpu_mb / 1024)) GB: free mode needs at least 8 GB of VRAM."
    return 1
  fi
  [ "${INGLEIS_FREE:-}" = 1 ] && return 0
  [ "${INGLEIS_YES:-}" = 1 ] && return 1  # unattended installs only switch it on with INGLEIS_FREE=1
  [ -r /dev/tty ] || return 1
  ans=""
  ask ans "Found $gpu_name ($((gpu_mb / 1024)) GB). Free mode: run the voice and the evaluation on it, no API keys? [Y/n] "
  case "$ans" in n|N|no|No) return 1 ;; esac
  return 0
}

if [ -f .env ]; then
  say "Keeping your existing .env"
  [ "${INGLEIS_FREE:-}" = 1 ] && want_free && enable_free
else
  umask 077  # .env holds your keys: readable only by you
  curl -fsSL -o .env "$BASE/env.example" || die "Could not download env.example"
  secret=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  set_env JWT_SECRET "$secret"

  if want_free; then enable_free; fi

  echo
  echo "Bring your own keys (Enter to skip; you can add them later in $DIR/.env)."
  if [ "$free" = 1 ]; then
    echo "Optional in free mode: GPT-Live sounds more natural and Claude corrects in more depth."
  else
    echo "Without keys it still runs, with a fake voice, so you can try the flow."
  fi
  openai=""; anthropic=""
  ask openai "  OpenAI key (voice partner): " secret
  ask anthropic "  Anthropic key (evaluation): " secret
  [ -n "$openai" ] && set_env OPENAI_API_KEY "$openai"
  [ -n "$anthropic" ] && set_env ANTHROPIC_API_KEY "$anthropic"
fi

port=$(sed -n 's/^WEB_PORT=\([0-9]*\).*/\1/p' .env | head -n1)
port="${port:-8088}"

say "Downloading images (the first time takes a few minutes)"
docker compose pull
docker compose up -d

printf 'Waiting for the app'
i=0
until curl -fsS -o /dev/null "http://localhost:$port/" 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -gt 60 ] && { echo; echo "It is taking long; check: cd $DIR && docker compose logs"; break; }
  printf '.'; sleep 2
done
echo

say "Ingleis is running: http://localhost:$port"
cat <<MSG

  Create your account there. Practising alone? Set SIGNUPS_OPEN=false in $DIR/.env afterwards.
  The audio service downloads its Whisper model (~470 MB) once, in the background.
  Free mode? The text model and the voice download on first start; until then the local voice
  says it is loading. Follow it with: cd $DIR && docker compose logs -f ollama-pull voice-local

  From your phone (needs HTTPS): set LAB_ACCESS_CODE in .env, then
    cd $DIR && docker compose --profile phone up -d && docker compose logs phone | grep trycloudflare

  Update:  cd $DIR && docker compose pull && docker compose up -d
  Stop:    cd $DIR && docker compose down        (your data stays)
MSG
