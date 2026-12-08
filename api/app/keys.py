"""Bring your own keys, per learner.

The server owner (users.server_keys) can use the keys in the server's .env; everyone else saves
their own in Perfil, so testers never spend the owner's credit. Keys are encrypted at rest with
AES-256-GCM (key = SHA-256 of KEYS_SECRET, or of JWT_SECRET when that is empty) and only ever
decrypted server side: the API to mint voice credentials, the Go worker (same scheme, see
worker/internal/keys) to call Claude. The browser only sees the last 4 characters.

A server with no keys at all is a development install: everyone gets the fake browser voice.
"""

from __future__ import annotations

import base64
import hashlib
import os
from datetime import datetime, timezone

import httpx
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import Settings
from .models import User, UserApiKey

PROVIDERS = ("openai", "anthropic", "gemini")
FIELD = {"openai": "openai_api_key", "anthropic": "anthropic_api_key", "gemini": "gemini_api_key"}
VOICE = ("openai", "gemini")
PREFIX = "v1:"


def _aead(s: Settings) -> AESGCM:
    secret = s.keys_secret or s.jwt_secret
    return AESGCM(hashlib.sha256(b"ingleis-user-keys:" + secret.encode()).digest())


def encrypt(s: Settings, plain: str) -> str:
    nonce = os.urandom(12)
    return PREFIX + base64.b64encode(nonce + _aead(s).encrypt(nonce, plain.encode(), None)).decode()


def decrypt(s: Settings, token: str) -> str | None:
    """None when the secret changed since it was saved (the learner has to enter it again)."""
    try:
        raw = base64.b64decode(token.removeprefix(PREFIX))
        return _aead(s).decrypt(raw[:12], raw[12:], None).decode()
    except Exception:
        return None


def server_has_keys(s: Settings) -> bool:
    return any(getattr(s, FIELD[p]) for p in PROVIDERS)


def own_keys(db: Session, user_id) -> dict[str, UserApiKey]:
    return {k.provider: k for k in db.scalars(select(UserApiKey).where(UserApiKey.user_id == user_id))}


def effective(db: Session, user: User, s: Settings) -> Settings:
    """Settings with this learner's keys: their own first, then the server's if they're the owner.
    Everything downstream (voice.choose, voice.mint) reads keys from here."""
    mine = own_keys(db, user.id)
    update: dict[str, str | None] = {}
    for p in PROVIDERS:
        own = decrypt(s, mine[p].ciphertext) if p in mine else None
        update[FIELD[p]] = own or (getattr(s, FIELD[p]) if user.server_keys else None)
    return s.model_copy(update=update)


def voice_ready(eff: Settings, s: Settings) -> bool:
    """False when the learner has no voice key on a server that does have keys: they must add
    theirs. On a server without any key, the fake voice is fine (development). The local voice
    (free mode) is open to every account on the server."""
    return bool(eff.openai_api_key or eff.gemini_api_key or s.local_voice) or not server_has_keys(s)


def evaluator_ready(eff: Settings, s: Settings) -> bool:
    """Whether the worker can write this learner's evaluations and scenarios with a real model:
    their Anthropic key (or the owner's), or the local model in free mode."""
    return s.llm_provider == "local" or bool(eff.anthropic_api_key)


def source(db: Session, user: User, s: Settings) -> dict[str, str]:
    """Per provider: "own" | "server" | "none"."""
    mine = own_keys(db, user.id)
    out = {}
    for p in PROVIDERS:
        if p in mine and decrypt(s, mine[p].ciphertext):
            out[p] = "own"
        elif user.server_keys and getattr(s, FIELD[p]):
            out[p] = "server"
        else:
            out[p] = "none"
    return out


def check(provider: str, key: str) -> bool | None:
    """Asks the provider whether the key works (a free model listing). True: accepted, False:
    rejected, None: couldn't reach it (saved anyway, unverified)."""
    if provider == "openai":
        req = ("https://api.openai.com/v1/models", {"Authorization": f"Bearer {key}"})
    elif provider == "anthropic":
        req = ("https://api.anthropic.com/v1/models", {"x-api-key": key, "anthropic-version": "2023-06-01"})
    else:
        req = ("https://generativelanguage.googleapis.com/v1beta/models", {"x-goog-api-key": key})
    try:
        r = httpx.get(req[0], headers=req[1], timeout=10)
    except httpx.HTTPError:
        return None
    if r.status_code in (400, 401, 403):
        return False
    return True if r.status_code < 300 else None


def save(db: Session, user: User, s: Settings, provider: str, key: str, verified: bool) -> UserApiKey:
    row = db.get(UserApiKey, (user.id, provider))
    if row is None:
        row = UserApiKey(user_id=user.id, provider=provider)
        db.add(row)
    row.ciphertext = encrypt(s, key)
    row.last4 = key[-4:]
    row.verified_at = datetime.now(timezone.utc) if verified else None
    return row
