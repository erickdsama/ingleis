import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, EmailStr, Field, computed_field, field_validator, model_validator

from . import catalog


class SignupIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=200)
    name: str | None = Field(None, max_length=120)


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(max_length=200)


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    email: str
    name: str | None


class ProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    role: str | None
    industry: str | None
    goals: list[str] = []
    goal_detail: str | None
    comforts: list[str] = []
    level_declared: str | None
    interests: list[str]
    ui_language: str
    ui_language_mode: str = "auto"
    # Last level the evaluator measured (CEFR-J, e.g. "B1.2"); None before the first evaluation.
    measured_level: str | None = None
    english_from: str = "B2.1"
    daily_minutes: int
    sessions_per_week: int = 4
    onboarded: bool = False

    # The first pick, for app versions still cached on phones that know one goal and one comfort.
    @computed_field
    @property
    def goal(self) -> str | None:
        return self.goals[0] if self.goals else None

    @computed_field
    @property
    def comfort(self) -> str | None:
        return self.comforts[0] if self.comforts else None


class ProfileIn(BaseModel):
    """Partial update: only the fields sent change."""

    role: str | None = Field(None, min_length=2, max_length=120)
    industry: str | None = Field(None, max_length=120)
    goals: list[str] | None = Field(None, min_length=1, max_length=8)
    goal_detail: str | None = Field(None, max_length=200)
    comforts: list[str] | None = Field(None, min_length=1, max_length=4)
    # One answer, as older app versions send it; becomes a one-item list.
    goal: str | None = Field(None, exclude=True)
    comfort: str | None = Field(None, exclude=True)
    level_declared: str | None = None
    interests: list[str] | None = Field(None, max_length=12)
    ui_language_mode: str | None = None
    daily_minutes: int | None = Field(None, ge=5, le=90)
    sessions_per_week: int | None = Field(None, ge=3, le=6)
    # Marks onboarding as done (sent by the last onboarding step).
    finish_onboarding: bool = False

    @model_validator(mode="after")
    def _single(self) -> "ProfileIn":
        if self.goal is not None and self.goals is None:
            self.goals = [self.goal]
        if self.comfort is not None and self.comforts is None:
            self.comforts = [self.comfort]
        for name, known in (("goals", catalog.GOAL_IDS), ("comforts", catalog.COMFORT_IDS)):
            v = getattr(self, name)
            if v is None:
                continue
            unknown = [x for x in v if x not in known]
            if unknown:
                raise ValueError(f"unknown {name}: {unknown}")
            setattr(self, name, list(dict.fromkeys(v)))  # keep order, drop repeats
        return self

    @field_validator("level_declared")
    @classmethod
    def _level(cls, v: str | None) -> str | None:
        if v is not None and v not in catalog.LEVEL_IDS:
            raise ValueError("unknown level")
        return v

    @field_validator("interests")
    @classmethod
    def _interests(cls, v: list[str] | None) -> list[str] | None:
        if v is None:
            return v
        unknown = [i for i in v if i not in catalog.INTEREST_IDS]
        if unknown:
            raise ValueError(f"unknown interests: {unknown}")
        return list(dict.fromkeys(v))  # keep order, drop repeats

    @field_validator("ui_language_mode")
    @classmethod
    def _lang(cls, v: str | None) -> str | None:
        if v is not None and v not in {"auto", "es", "en"}:
            raise ValueError("ui_language_mode must be auto, es or en")
        return v


class SessionIn(BaseModel):
    mode: str
    planned_minutes: int = Field(15, ge=3, le=45)
    plan: dict[str, Any] = Field(default_factory=dict)

    @field_validator("mode")
    @classmethod
    def _mode(cls, v: str) -> str:
        if v not in catalog.MODES:
            raise ValueError("unknown mode")
        return v


class SessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    mode: str
    status: str
    planned_minutes: int
    plan: dict[str, Any]
    provider: str | None
    active_ms: int
    user_speech_ms: int
    tutor_speech_ms: int
    summary: str | None
    started_at: datetime | None
    ended_at: datetime | None
    created_at: datetime


class TodayOut(BaseModel):
    """What the home screen proposes. `plan` goes back unchanged when the session is created."""

    mode: str
    minutes: int
    title: str
    detail: str
    reviews: int = 0
    plan: dict[str, Any] = Field(default_factory=dict)
