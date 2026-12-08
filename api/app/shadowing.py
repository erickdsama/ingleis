"""Shadowing: hear a natural phrase, say it the same way (words, rhythm, intonation).

What gets practiced, in order (5 phrases per round):
1. Pronunciation cards due in the review deck (words that didn't come through last time).
2. Phrases that use this week's focus skill (from the study plan).
3. The learner's own corrected sentences from the review deck (short ones), so they shadow what
   they actually need to say.
4. Phrases for their goal (meetings, interviews, ...) and level.

Phrases are written for adults at work, in natural American English with everyday reductions,
and tagged with the skills they exercise. Nothing here is written for one profession: work
phrases are generic ("the project", "the client"), and the learner's own sentences bring their
field in."""

from __future__ import annotations

import hashlib
import random
import uuid
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from .i18n import current, tr
from .models import Profile, ReviewItem, ShadowAttempt
from .session_state import now

ROUND = 5
MAX_WORDS = 18


@dataclass(frozen=True)
class Phrase:
    text: str
    goals: tuple[str, ...]
    skills: tuple[str, ...] = ()
    level: str = "B1"  # A2 | B1 | B2
    note_es: str = ""

    @property
    def id(self) -> str:
        return "b-" + hashlib.sha1(self.text.encode()).hexdigest()[:10]


ALL = ("meetings", "interviews", "presentations", "clients", "small_talk", "travel", "other")
P = Phrase
BANK: list[Phrase] = [
    # Meetings
    P("I've been working on the new feature all week.", ("meetings",), ("present_perfect",), "B1", "“I've been” suena casi “aiv bin”."),
    P("We haven't finished the review yet, but we're close.", ("meetings",), ("present_perfect", "connectors"), "B1"),
    P("Can you walk me through what happened?", ("meetings", "clients"), ("questions", "phrasal_verbs"), "B1", "“walk me through” va todo junto."),
    P("I'm not sure I follow. Could you say that again?", ("meetings", "clients"), ("modals", "questions"), "A2"),
    P("If we push it to next week, we'll have time to test it.", ("meetings",), ("conditionals", "phrasal_verbs"), "B1"),
    P("I think we should go with the simpler option.", ("meetings",), ("modals", "phrasal_verbs"), "A2"),
    P("Just to be clear, the deadline is Friday, right?", ("meetings", "clients"), ("questions",), "A2", "El “right?” final sube."),
    P("That's a good point. I hadn't thought about that.", ("meetings",), ("past_perfect",), "B2"),
    P("Let me check with the team and get back to you.", ("meetings", "clients"), ("phrasal_verbs",), "A2", "“get back to you” suena “get backtoyou”."),
    P("Yesterday I fixed the bug and deployed it to staging.", ("meetings",), ("past_simple",), "A2", "“fixed” termina en /t/: “fikst”."),
    P("The main issue is that we don't have enough data.", ("meetings", "presentations"), ("subject_pronouns", "countables"), "B1"),
    P("I'd rather wait until we know more.", ("meetings",), ("modals", "gerund_infinitive"), "B2"),
    # Interviews
    P("I've worked as a team lead for about three years.", ("interviews",), ("present_perfect",), "B1"),
    P("What I enjoy the most is solving hard problems.", ("interviews",), ("gerund_infinitive", "word_order"), "B1"),
    P("In my last job, I was in charge of the whole project.", ("interviews",), ("past_simple", "prepositions"), "B1"),
    P("One thing I'd like to improve is my public speaking.", ("interviews",), ("modals", "gerund_infinitive"), "B1"),
    P("We were running out of time, so I decided to split the work.", ("interviews",), ("past_simple", "phrasal_verbs"), "B2"),
    P("I'm really excited about this role.", ("interviews",), ("prepositions",), "A2"),
    # Presentations
    P("Today I'm going to talk about three things.", ("presentations",), ("future_forms",), "A2", "“going to” suele sonar “gonna”."),
    P("As you can see, the numbers went up after the change.", ("presentations",), ("past_simple", "connectors"), "B1"),
    P("Let's move on to the next slide.", ("presentations",), ("phrasal_verbs",), "A2"),
    P("To sum up, it's faster, cheaper and easier to use.", ("presentations",), ("comparatives", "connectors"), "B1"),
    P("Does anyone have any questions so far?", ("presentations", "meetings"), ("questions",), "A2"),
    # Clients
    P("Thanks for your patience. We're looking into it.", ("clients",), ("phrasal_verbs",), "A2"),
    P("Would it work for you if we met on Thursday?", ("clients",), ("conditionals", "questions"), "B2"),
    P("I completely understand. Let me see what I can do.", ("clients",), ("register",), "A2"),
    P("We'll send you the details by the end of the day.", ("clients",), ("future_forms", "prepositions"), "A2"),
    P("I'm afraid that won't be possible this month.", ("clients",), ("register", "future_forms"), "B1"),
    # Small talk
    P("How was your weekend? Did you do anything fun?", ("small_talk",), ("past_simple", "questions"), "A2", "“Did you” suena “didja”."),
    P("I've never been there, but I'd love to go.", ("small_talk", "travel"), ("present_perfect", "modals"), "B1"),
    P("It's been crazy busy lately.", ("small_talk",), ("present_perfect",), "B1"),
    P("I'm thinking about getting a dog.", ("small_talk",), ("gerund_infinitive", "prepositions"), "A2"),
    P("We should grab lunch sometime.", ("small_talk",), ("modals",), "A2"),
    # Travel
    P("Could you tell me how to get to the station?", ("travel",), ("questions", "modals"), "A2"),
    P("I'd like to check in, please. I have a reservation.", ("travel",), ("modals", "articles"), "A2"),
    P("Is there a pharmacy around here?", ("travel",), ("subject_pronouns", "articles"), "A2"),
    # Any goal
    P("I used to be really nervous speaking English.", ALL, ("past_simple", "gerund_infinitive"), "B1"),
    P("It depends on how much time we have.", ALL, ("prepositions", "subject_pronouns"), "B1"),
    P("I'm better at writing than speaking.", ALL, ("comparatives", "gerund_infinitive"), "B1"),
    P("If I had more time, I'd practice every day.", ALL, ("conditionals",), "B2"),
    P("There are a lot of people who work from home now.", ALL, ("subject_pronouns", "countables"), "B1"),
    P("I'm used to working with people in other time zones.", ALL, ("gerund_infinitive", "prepositions"), "B2"),
]
BY_ID = {p.id: p for p in BANK}
LEVEL_ORDER = {"A1": 0, "A2": 1, "B1": 2, "B2": 3, "C1": 4, "C2": 5}


@dataclass
class Item:
    id: str
    text: str
    source: str  # pronunciation | focus | yours | goal
    why_es: str = ""
    note_es: str = ""
    review_id: str | None = None
    words: list[str] = field(default_factory=list)  # words to watch (pronunciation cards)

    def dict(self) -> dict:
        return {
            "id": self.id, "text": self.text, "source": self.source, "why_es": self.why_es,
            "note_es": self.note_es, "review_id": self.review_id, "words": self.words,
        }


def _note(p: Phrase) -> str:
    """Pronunciation hints are written for Spanish speakers; the English interface skips them."""
    return p.note_es if current() == "es" else ""


def _fits(level: str | None, p: Phrase) -> bool:
    lv = LEVEL_ORDER.get((level or "B1")[:2], 2)
    return LEVEL_ORDER[p.level] <= lv + 1  # a little above the learner's level, never far


def pron_item(it: ReviewItem) -> Item:
    return Item(
        id=f"r-{it.id}", text=it.better, source="pronunciation", review_id=str(it.id),
        why_es=tr(f"Repaso: “{it.said}” no se entendió la última vez", f"Review: “{it.said}” wasn't clear last time"), words=[w for w in it.said.split(", ") if w],
    )


def resolve(db: Session, user_id: uuid.UUID, phrase_id: str) -> Item | None:
    """A phrase id back to its text, only if it's one this learner may practice."""
    if phrase_id in BY_ID:
        p = BY_ID[phrase_id]
        return Item(p.id, p.text, "goal", note_es=_note(p))
    if phrase_id.startswith("r-"):
        try:
            rid = uuid.UUID(phrase_id[2:])
        except ValueError:
            return None
        it = db.get(ReviewItem, rid)
        if it and it.user_id == user_id and len(it.better.split()) <= MAX_WORDS:
            return pron_item(it) if it.category == "pronunciation" else Item(phrase_id, it.better, "yours", review_id=str(it.id))
    return None


def pick(db: Session, profile: Profile, focus: str | None = None, only: str | None = None, n: int = ROUND) -> list[Item]:
    """Today's round. `only` puts that phrase first (from the review deck)."""
    uid = profile.user_id
    out: list[Item] = []
    seen: set[str] = set()

    def add(it: Item) -> None:
        key = it.text.lower().strip()
        if key not in seen and len(out) < n:
            seen.add(key)
            out.append(it)

    if only:
        it = resolve(db, uid, only)
        if it:
            add(it)
    t = now()
    due = db.scalars(
        select(ReviewItem)
        .where(ReviewItem.user_id == uid, ReviewItem.status == "active", ReviewItem.category == "pronunciation", ReviewItem.due_at <= t)
        .order_by(ReviewItem.due_at)
        .limit(2)
    ).all()
    for it in due:
        add(pron_item(it))

    # Recently shadowed phrases rest for a few rounds.
    recent = set(db.scalars(select(ShadowAttempt.phrase_id).where(ShadowAttempt.user_id == uid).order_by(ShadowAttempt.created_at.desc()).limit(25)))
    level = profile.level_declared
    goals = set(profile.goals or []) or {"other"}
    # A stable shuffle per learner and day: the same round if they come back the same day.
    rnd = random.Random(f"{uid}-{t.date()}")
    bank = [p for p in BANK if _fits(level, p) and p.id not in recent]
    rnd.shuffle(bank)

    if focus:
        for p in [p for p in bank if focus in p.skills][:2]:
            add(Item(p.id, p.text, "focus", why_es=tr("Usa el tema de tu semana", "Uses your week's focus"), note_es=_note(p)))

    mine = db.scalars(
        select(ReviewItem)
        .where(ReviewItem.user_id == uid, ReviewItem.status.in_(["active", "mastered"]), ReviewItem.category != "pronunciation")
        .order_by(ReviewItem.created_at.desc())
        .limit(30)
    ).all()
    mine = [m for m in mine if 4 <= len(m.better.split()) <= MAX_WORDS and f"r-{m.id}" not in recent]
    for m in mine[:1]:
        add(Item(f"r-{m.id}", m.better, "yours", why_es=tr("Tu frase corregida de una plática", "Your corrected sentence from a talk"), review_id=str(m.id)))

    # Phrases for any of their goals first; the shuffle above mixes their goals in each round.
    for p in sorted(bank, key=lambda p: not goals & set(p.goals)):
        add(Item(p.id, p.text, "goal", note_es=_note(p)))
    # Everything practiced recently? Fall back to the full bank.
    if len(out) < n:
        for p in BANK:
            add(Item(p.id, p.text, "goal", note_es=_note(p)))
    return out
