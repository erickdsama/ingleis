"""Settings from environment variables. Defaults fit one 12 GB GPU (for example an RTX 3060)."""

import os
from dataclasses import dataclass, field


def _env(name: str, default: str) -> str:
    v = os.environ.get(name)
    return v if v not in (None, "") else default


@dataclass
class Settings:
    # Shared with the API: it signs the short-lived ticket the browser brings (instructions, voice).
    jwt_secret: str = field(default_factory=lambda: _env("JWT_SECRET", "dev-only-secret-change-me-0000000000000000"))

    # Any OpenAI-compatible chat endpoint: Ollama (default), llama.cpp server, LM Studio, vLLM.
    llm_base_url: str = field(default_factory=lambda: _env("LOCAL_LLM_URL", "http://ollama:11434/v1"))
    llm_model: str = field(default_factory=lambda: _env("LOCAL_LLM_MODEL", "qwen3.5:9b"))
    llm_api_key: str = field(default_factory=lambda: _env("LOCAL_LLM_API_KEY", "local"))
    # "none" turns thinking off on models that think by default (Qwen 3.x): thinking adds seconds
    # before the first word. Empty: send nothing and let the model decide.
    llm_reasoning: str = field(default_factory=lambda: _env("LOCAL_LLM_REASONING", "none"))
    # Appended to the tutor prompt. Older Ollama builds ignore reasoning_effort; "/no_think" is
    # Qwen 3's own switch for those.
    llm_prompt_suffix: str = field(default_factory=lambda: os.environ.get("LOCAL_LLM_PROMPT_SUFFIX", ""))
    llm_max_tokens: int = field(default_factory=lambda: int(_env("LOCAL_LLM_MAX_TOKENS", "220")))

    # Small local models rarely notice the learner's mistakes on their own while chatting. With
    # this on, a short extra pass rewrites each learner turn correctly first, and the tutor is told
    # to echo that version back naturally (a recast). Costs a few hundred ms per turn on a GPU.
    recast_pass: bool = field(default_factory=lambda: _env("LOCAL_RECAST_PASS", "true").lower() in ("1", "true", "yes"))

    # cuda | cpu | auto (cuda when a GPU is visible).
    device: str = field(default_factory=lambda: _env("LOCAL_DEVICE", "auto"))
    # faster-whisper model for live turns: small.en is quick and good with accents; base.en on CPU.
    stt_model: str = field(default_factory=lambda: _env("LOCAL_STT_MODEL", "small.en"))
    models_dir: str = field(default_factory=lambda: _env("MODELS_DIR", "/models"))
    # Kokoro voice. American English: af_heart (default), af_bella, af_nicole, am_michael, am_fenrir.
    voice: str = field(default_factory=lambda: _env("LOCAL_VOICE_NAME", "af_heart"))
    speed: float = field(default_factory=lambda: float(_env("LOCAL_VOICE_SPEED", "1.0")))

    # Silence that ends the learner's turn. Learners pause mid-sentence to think, so this is longer
    # than a chat assistant's; "hold to keep thinking" suspends it entirely.
    end_silence_ms: int = field(default_factory=lambda: int(_env("LOCAL_END_SILENCE_MS", "900")))
    # Speech the learner must keep up over the tutor before the tutor stops (barge-in).
    barge_in_ms: int = field(default_factory=lambda: int(_env("LOCAL_BARGE_IN_MS", "350")))
    # Hard cap per connection, like LAB_MAX_MINUTES for the paid voices.
    max_minutes: int = field(default_factory=lambda: int(_env("LOCAL_MAX_MINUTES", "40")))
