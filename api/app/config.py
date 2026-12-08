from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All runtime configuration comes from environment variables (or a .env file).

    Bring your own keys: every provider whose key is missing is simply left out of the lab,
    and with no keys at all the app runs a fake voice in the browser.
    """

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://ingleis:ingleis@localhost:5442/ingleis"
    # Sign the login tokens. Change it on any real deployment (any long random string).
    jwt_secret: str = "dev-only-secret-change-me-0000000000000000"
    # Encrypts the learners' own API keys in the database. Empty: derived from JWT_SECRET. Changing
    # it (or JWT_SECRET when this is empty) makes saved keys unreadable: learners re-enter them.
    keys_secret: str | None = None
    jwt_ttl_minutes: int = 60 * 24 * 30
    # Self-hosted for yourself? Turn sign-ups off after creating your account.
    signups_open: bool = True

    cors_origins: list[str] = ["http://localhost:5173", "http://localhost:8088"]
    data_dir: str = "./data"

    # auto | gpt_live | realtime_mini | gemini_live | local | fake. "auto" uses the first provider
    # with a key, then the local voice if it is on.
    voice_provider: str = "auto"
    # Monthly spend per learner (USD, estimated from list prices). From 80% on, sessions use the
    # cheapest voice and the cheaper evaluation model. 0 turns the cap off.
    monthly_budget_usd: float = 50.0
    # Sessions without a heartbeat for this long count as abandoned and can be taken over.
    heartbeat_timeout_seconds: int = 60
    # Where session audio lives (one folder per user and session).
    audio_dir: str = "./data/audio"
    # The audio service (whisper.cpp), used live by "say it again" in review.
    audio_url: str = "http://localhost:8090"
    # Uploaded meetings: largest file accepted, and how long the recording (with other people's
    # voices) may wait for the learner to pick their voice before it is deleted anyway.
    meeting_max_mb: int = 300
    meeting_keep_hours: int = 24
    # river (Go worker picks jobs from Postgres) | memory (tests)
    queue_backend: str = "river"

    openai_api_key: str | None = None
    # Full-duplex primary candidate.
    openai_live_model: str = "gpt-live-1.1"
    openai_live_voice: str = "marin"
    # Turn-based cheap candidate (same API Cracker uses).
    openai_realtime_model: str = "gpt-realtime-2.1-mini"
    openai_realtime_voice: str = "marin"

    gemini_api_key: str | None = None
    # Only read to show whether evaluation is set up; the Go worker is what calls Claude.
    anthropic_api_key: str | None = None
    gemini_live_model: str = "gemini-3.1-flash-live-preview"
    gemini_live_voice: str = "Aoede"

    # Model voice for shadowing (text to speech): auto | gemini | openai | browser. "auto" uses
    # Gemini TTS if there's a Gemini key, then OpenAI, else the browser's own voice (robotic,
    # development only). Generated audio is cached on disk, so each phrase is paid for once.
    tts_provider: str = "auto"
    gemini_tts_model: str = "gemini-3.8-flash-tts"
    gemini_tts_voice: str = "Kore"
    # gpt-4o-mini-tts is retired by OpenAI on 2027-01-06; set a newer /v1/audio/speech model here.
    openai_tts_model: str = "gpt-4o-mini-tts"
    openai_tts_voice: str = "marin"

    # Free mode: the local voice partner (voice-local service: Whisper + a local LLM + Kokoro) runs
    # on this machine's GPU. Turned on by the "local" compose profile; needs no keys.
    local_voice: bool = False
    # Where the browser opens the local voice WebSocket (the web container proxies it).
    local_voice_path: str = "/local-voice/ws"
    # Shown in the app and stored with each session; the voice-local service decides the real ones.
    local_llm_model: str = "qwen3.5:9b"
    local_voice_name: str = "af_heart"
    # anthropic | local. The worker reads the same LLM_PROVIDER: "local" evaluates with the local
    # model (free mode) and needs no Anthropic key.
    llm_provider: str = "anthropic"
    # How long the browser has to open the local voice after the session starts.
    local_ticket_minutes: int = 2

    # Required by the lab endpoints when set. Set it on any deployment reachable from the internet,
    # otherwise anyone who finds the URL can spend your voice credit.
    lab_access_code: str | None = None

    # Hard cap for one lab conversation, so a forgotten tab can't burn the budget.
    lab_max_minutes: int = 12


@lru_cache
def get_settings() -> Settings:
    return Settings()
