"""Onboarding options. They are examples, never the only answers: every question also takes
"other" with free text, so nothing is written for one profession."""

from typing import Any

ROLES: list[dict[str, Any]] = [
    {"id": "software", "label": "Desarrollo de software", "role": "software developer", "interests": ["technology", "business"]},
    {"id": "health", "label": "Salud / enfermería", "role": "nurse", "interests": ["health", "science"]},
    {"id": "sales", "label": "Ventas", "role": "sales representative", "interests": ["business", "economy"]},
    {"id": "design", "label": "Diseño", "role": "designer", "interests": ["design", "technology", "culture"]},
    {"id": "teaching", "label": "Docencia", "role": "teacher", "interests": ["education", "science"]},
    {"id": "support", "label": "Atención a clientes", "role": "customer support specialist", "interests": ["business", "technology"]},
    {"id": "finance", "label": "Finanzas", "role": "financial analyst", "interests": ["economy", "business"]},
    {"id": "marketing", "label": "Marketing", "role": "marketing specialist", "interests": ["business", "culture"]},
]

GOALS: list[dict[str, str]] = [
    {"id": "meetings", "label": "Juntas de trabajo", "en": "speak up in work meetings"},
    {"id": "interviews", "label": "Entrevistas", "en": "do well in job interviews"},
    {"id": "presentations", "label": "Presentaciones", "en": "give presentations"},
    {"id": "clients", "label": "Hablar con clientes", "en": "talk with clients"},
    {"id": "travel", "label": "Viajes", "en": "get by while traveling"},
    {"id": "small_talk", "label": "Plática casual", "en": "make small talk with coworkers"},
]

COMFORT: list[dict[str, str]] = [
    {"id": "freeze", "label": "Me bloqueo", "hint": "Entiendo, pero no me salen las palabras"},
    {"id": "slow", "label": "Voy lento", "hint": "Me entienden, pero tardo en armar las frases"},
    {"id": "errors", "label": "Hablo con errores", "hint": "Tengo soltura, pero se me escapan cosas"},
    {"id": "polish", "label": "Quiero pulir", "hint": "Me siento bien, quiero sonar más natural"},
]

LEVELS: list[dict[str, str]] = [
    {"id": "A2", "label": "Básico", "hint": "Frases cortas sobre temas conocidos"},
    {"id": "B1", "label": "Intermedio", "hint": "Me doy a entender en el trabajo, con esfuerzo"},
    {"id": "B2", "label": "Intermedio alto", "hint": "Participo en juntas, me faltan matices"},
    {"id": "C1", "label": "Avanzado", "hint": "Hablo con fluidez, quiero sonar natural"},
]

INTERESTS: list[dict[str, str]] = [
    {"id": "technology", "label": "Tecnología"},
    {"id": "business", "label": "Negocios"},
    {"id": "economy", "label": "Economía"},
    {"id": "science", "label": "Ciencia"},
    {"id": "health", "label": "Salud"},
    {"id": "sports", "label": "Deportes"},
    {"id": "culture", "label": "Cultura y entretenimiento"},
    {"id": "design", "label": "Diseño"},
    {"id": "education", "label": "Educación"},
    {"id": "environment", "label": "Medio ambiente"},
    {"id": "politics", "label": "Política"},
    {"id": "travel", "label": "Viajes"},
]

GOAL_IDS = {g["id"] for g in GOALS} | {"other"}
COMFORT_IDS = {c["id"] for c in COMFORT}
LEVEL_IDS = {lv["id"] for lv in LEVELS}
INTEREST_IDS = {i["id"] for i in INTERESTS}

MODES = {"diagnostic", "today", "news", "situation", "structures", "story", "free", "check"}


def options() -> dict[str, Any]:
    return {"roles": ROLES, "goals": GOALS, "comfort": COMFORT, "levels": LEVELS, "interests": INTERESTS}


def goal_in_english(goal: str | None, detail: str | None) -> str:
    if goal == "other" and detail:
        return detail
    return next((g["en"] for g in GOALS if g["id"] == goal), "speak English with confidence at work")
