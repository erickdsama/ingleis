"""Onboarding options. They are examples, never the only answers: every question also takes
"other" with free text, so nothing is written for one profession."""

from typing import Any

from .i18n import pick

ROLES: list[dict[str, Any]] = [
    {"id": "software", "label": "Desarrollo de software", "label_en": "Software development", "role": "software developer", "interests": ["technology", "business"]},
    {"id": "health", "label": "Salud / enfermería", "label_en": "Health / nursing", "role": "nurse", "interests": ["health", "science"]},
    {"id": "sales", "label": "Ventas", "label_en": "Sales", "role": "sales representative", "interests": ["business", "economy"]},
    {"id": "design", "label": "Diseño", "label_en": "Design", "role": "designer", "interests": ["design", "technology", "culture"]},
    {"id": "teaching", "label": "Docencia", "label_en": "Teaching", "role": "teacher", "interests": ["education", "science"]},
    {"id": "support", "label": "Atención a clientes", "label_en": "Customer support", "role": "customer support specialist", "interests": ["business", "technology"]},
    {"id": "finance", "label": "Finanzas", "label_en": "Finance", "role": "financial analyst", "interests": ["economy", "business"]},
    {"id": "marketing", "label": "Marketing", "label_en": "Marketing", "role": "marketing specialist", "interests": ["business", "culture"]},
]

GOALS: list[dict[str, str]] = [
    {"id": "meetings", "label": "Juntas de trabajo", "label_en": "Work meetings", "en": "speak up in work meetings"},
    {"id": "interviews", "label": "Entrevistas", "label_en": "Job interviews", "en": "do well in job interviews"},
    {"id": "presentations", "label": "Presentaciones", "label_en": "Presentations", "en": "give presentations"},
    {"id": "clients", "label": "Hablar con clientes", "label_en": "Talking with clients", "en": "talk with clients"},
    {"id": "travel", "label": "Viajes", "label_en": "Travel", "en": "get by while traveling"},
    {"id": "small_talk", "label": "Plática casual", "label_en": "Small talk", "en": "make small talk with coworkers"},
]

COMFORT: list[dict[str, str]] = [
    {"id": "freeze", "label": "Me bloqueo", "hint": "Entiendo, pero no me salen las palabras", "label_en": "I freeze", "hint_en": "I understand, but the words don't come out"},
    {"id": "slow", "label": "Voy lento", "hint": "Me entienden, pero tardo en armar las frases", "label_en": "I'm slow", "hint_en": "People understand me, but building sentences takes time"},
    {"id": "errors", "label": "Hablo con errores", "hint": "Tengo soltura, pero se me escapan cosas", "label_en": "I make mistakes", "hint_en": "I'm fluent, but things slip"},
    {"id": "polish", "label": "Quiero pulir", "hint": "Me siento bien, quiero sonar más natural", "label_en": "I want to polish", "hint_en": "I feel good, I want to sound more natural"},
]

LEVELS: list[dict[str, str]] = [
    {"id": "A2", "label": "Básico", "hint": "Frases cortas sobre temas conocidos", "label_en": "Basic", "hint_en": "Short sentences on familiar topics"},
    {"id": "B1", "label": "Intermedio", "hint": "Me doy a entender en el trabajo, con esfuerzo", "label_en": "Intermediate", "hint_en": "I get my point across at work, with effort"},
    {"id": "B2", "label": "Intermedio alto", "hint": "Participo en juntas, me faltan matices", "label_en": "Upper intermediate", "hint_en": "I take part in meetings, I miss some nuance"},
    {"id": "C1", "label": "Avanzado", "hint": "Hablo con fluidez, quiero sonar natural", "label_en": "Advanced", "hint_en": "I speak fluently, I want to sound natural"},
]

INTERESTS: list[dict[str, str]] = [
    {"id": "technology", "label": "Tecnología", "label_en": "Technology"},
    {"id": "business", "label": "Negocios", "label_en": "Business"},
    {"id": "economy", "label": "Economía", "label_en": "Economy"},
    {"id": "science", "label": "Ciencia", "label_en": "Science"},
    {"id": "health", "label": "Salud", "label_en": "Health"},
    {"id": "sports", "label": "Deportes", "label_en": "Sports"},
    {"id": "culture", "label": "Cultura y entretenimiento", "label_en": "Culture and entertainment"},
    {"id": "design", "label": "Diseño", "label_en": "Design"},
    {"id": "education", "label": "Educación", "label_en": "Education"},
    {"id": "environment", "label": "Medio ambiente", "label_en": "Environment"},
    {"id": "politics", "label": "Política", "label_en": "Politics"},
    {"id": "travel", "label": "Viajes", "label_en": "Travel"},
]

GOAL_IDS = {g["id"] for g in GOALS} | {"other"}
COMFORT_IDS = {c["id"] for c in COMFORT}
LEVEL_IDS = {lv["id"] for lv in LEVELS}
INTEREST_IDS = {i["id"] for i in INTERESTS}

MODES = {"diagnostic", "today", "news", "situation", "structures", "story", "free", "check"}


def _localized(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Labels and hints in the interface language; the *_en copies stay out of the response."""
    out = []
    for it in items:
        row = {k: v for k, v in it.items() if not k.endswith("_en")}
        row["label"] = pick(it, "label")
        if "hint" in it:
            row["hint"] = pick(it, "hint")
        out.append(row)
    return out


def options() -> dict[str, Any]:
    return {k: _localized(v) for k, v in
            {"roles": ROLES, "goals": GOALS, "comfort": COMFORT, "levels": LEVELS, "interests": INTERESTS}.items()}


def goals_in_english(goals: list[str] | None, detail: str | None) -> str:
    """All their goals in one phrase for the prompts: "speak up in work meetings and give presentations"."""
    parts = []
    for goal in goals or []:
        if goal == "other":
            if detail:
                parts.append(detail)
            continue
        parts.extend(g["en"] for g in GOALS if g["id"] == goal)
    parts = list(dict.fromkeys(parts))
    if not parts:
        return "speak English with confidence at work"
    return parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]
