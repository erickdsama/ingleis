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
  case "$2" in *[!A-Za-z0-9_.-]*) die "Unexpected characters in $1; edit $DIR/.env by hand." ;; esac
  if grep -q "^$1=" .env; then
    sed "s|^$1=.*|$1=$2|" .env >.env.tmp && mv .env.tmp .env
  else
    printf '%s=%s\n' "$1" "$2" >>.env
  fi
}

if [ -f .env ]; then
  say "Keeping your existing .env"
else
  umask 077  # .env holds your keys: readable only by you
  curl -fsSL -o .env "$BASE/env.example" || die "Could not download env.example"
  secret=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  set_env JWT_SECRET "$secret"

  echo
  echo "Bring your own keys (Enter to skip; you can add them later in $DIR/.env)."
  echo "Without keys it still runs, with a fake voice, so you can try the flow."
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

  From your phone (needs HTTPS): set LAB_ACCESS_CODE in .env, then
    cd $DIR && docker compose --profile phone up -d && docker compose logs phone | grep trycloudflare

  Update:  cd $DIR && docker compose pull && docker compose up -d
  Stop:    cd $DIR && docker compose down        (your data stays)
MSG
