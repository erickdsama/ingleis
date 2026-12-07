"""The skill map. Every correction the evaluator makes is tagged with one of these keys, and the
learner's progress is a score per key. Grammar keys follow the CEFR-J grammar profile loosely,
with extra weight on what Spanish speakers trip over (dropped subjects, articles, prepositions).

This list is the single source: the API writes it to the `skills` table at startup and the Go
worker reads the keys from there to build the evaluator's JSON schema.
"""

from typing import Any

from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from .i18n import current

# kind: grammar | vocabulary | discourse | fluency. "structure" links a skill to a drill in
# scenarios.STRUCTURES so the planner can turn a weak skill into a practice session.
SKILLS: list[dict[str, Any]] = [
    {"key": "past_simple", "kind": "grammar", "cefr": "A2", "name_es": "Pasado simple", "name_en": "Past simple"},
    {"key": "present_perfect", "kind": "grammar", "cefr": "B1", "name_es": "Present perfect", "name_en": "Present perfect"},
    {"key": "past_perfect", "kind": "grammar", "cefr": "B2", "name_es": "Past perfect", "name_en": "Past perfect"},
    {"key": "future_forms", "kind": "grammar", "cefr": "A2", "name_es": "Futuro (will / going to)", "name_en": "Future forms"},
    {"key": "tense_consistency", "kind": "grammar", "cefr": "B1", "name_es": "Tiempos verbales", "name_en": "Tense consistency"},
    {"key": "subject_verb", "kind": "grammar", "cefr": "A2", "name_es": "Concordancia (he works)", "name_en": "Subject-verb agreement"},
    {"key": "subject_pronouns", "kind": "grammar", "cefr": "A2", "name_es": "Sujeto (it is, there is)", "name_en": "Subjects and pronouns"},
    {"key": "articles", "kind": "grammar", "cefr": "A2", "name_es": "Artículos (a / the)", "name_en": "Articles"},
    {"key": "prepositions", "kind": "grammar", "cefr": "A2", "name_es": "Preposiciones", "name_en": "Prepositions"},
    {"key": "questions", "kind": "grammar", "cefr": "A2", "name_es": "Hacer preguntas", "name_en": "Question forms"},
    {"key": "word_order", "kind": "grammar", "cefr": "A2", "name_es": "Orden de palabras", "name_en": "Word order"},
    {"key": "conditionals", "kind": "grammar", "cefr": "B1", "name_es": "Condicionales (if)", "name_en": "Conditionals"},
    {"key": "modals", "kind": "grammar", "cefr": "B1", "name_es": "Modales (should, could, might)", "name_en": "Modal verbs"},
    {"key": "gerund_infinitive", "kind": "grammar", "cefr": "B1", "name_es": "-ing o to + verbo", "name_en": "Gerund or infinitive"},
    {"key": "comparatives", "kind": "grammar", "cefr": "A2", "name_es": "Comparativos", "name_en": "Comparatives"},
    {"key": "passive", "kind": "grammar", "cefr": "B1", "name_es": "Voz pasiva", "name_en": "Passive voice"},
    {"key": "countables", "kind": "grammar", "cefr": "A2", "name_es": "Plurales y contables", "name_en": "Plurals and countables"},
    {"key": "word_choice", "kind": "vocabulary", "cefr": "B1", "name_es": "Palabra correcta (falsos amigos)", "name_en": "Word choice"},
    {"key": "collocations", "kind": "vocabulary", "cefr": "B2", "name_es": "Combinaciones naturales", "name_en": "Collocations"},
    {"key": "phrasal_verbs", "kind": "vocabulary", "cefr": "B1", "name_es": "Phrasal verbs", "name_en": "Phrasal verbs"},
    {"key": "work_vocabulary", "kind": "vocabulary", "cefr": "B1", "name_es": "Vocabulario de tu trabajo", "name_en": "Work vocabulary"},
    {"key": "connectors", "kind": "discourse", "cefr": "B1", "name_es": "Conectores", "name_en": "Linking words"},
    {"key": "structure", "kind": "discourse", "cefr": "B1", "name_es": "Ordenar tus ideas", "name_en": "Organizing ideas"},
    {"key": "register", "kind": "discourse", "cefr": "B2", "name_es": "Tono y cortesía", "name_en": "Register and politeness"},
    {"key": "fillers", "kind": "fluency", "cefr": "B1", "name_es": "Muletillas", "name_en": "Filler words"},
    {"key": "pauses", "kind": "fluency", "cefr": "B1", "name_es": "Pausas largas", "name_en": "Long pauses"},
]

KEYS = {s["key"] for s in SKILLS}
BY_KEY = {s["key"]: s for s in SKILLS}


def skill_name(key: str | None, default: str | None = None) -> str | None:
    """The skill's name in the interface language (see i18n)."""
    sk = BY_KEY.get(key or "")
    if not sk:
        return default
    return sk["name_en"] if current() == "en" else sk["name_es"]


def seed(db: Session) -> None:
    from .models import Skill

    for i, s in enumerate(SKILLS):
        row = {**s, "position": i}
        db.execute(pg_insert(Skill).values(**row).on_conflict_do_update(index_elements=["key"], set_=row))
    db.commit()
