"""The study plan: what the learner works on this week and this month, and why.

- A cycle lasts 4 weeks and has one measurable goal: reach the next CEFR-J sub-level (B1.1 -> B1.2).
  It is met when the cycle's 3 focus skills reach "mastered" (75+), filler words per minute drop
  by a quarter and speech gets more fluent (words per minute and words per AS-unit up 10%).
- A week has one focus (one of the cycle's skills: the weakest, weighted by days without practice)
  and a fixed set of sessions in order (situation, structures, news, 4/3/2 story for 4 a week),
  closed by a 5-minute check. Weeks count sessions, not calendar days: skipping a day loses nothing.
- After every evaluation the plan adjusts: difficulty goes up after two good results on the focus
  and down after a bad one; many filler words move the 4/3/2 story forward; a skill not practiced
  for 10+ days is added to the next situation; 1-2 due review items are woven into the talk.

Everything is derived from sessions and evaluations already stored, so nothing needs the worker:
the only state is which cycle and week are open, their focus and their baseline.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from statistics import mean
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import scenarios
from .i18n import tr
from .models import Evaluation, PracticeSession, Profile, ReviewItem, SkillScore, StudyCycle, StudyWeek
from .session_state import now
from .skills import BY_KEY, skill_name

CYCLE_WEEKS = 4
SUBLEVELS = ["A1.1", "A1.2", "A1.3", "A2.1", "A2.2", "B1.1", "B1.2", "B2.1", "B2.2", "C1", "C2"]
MASTERED = 75.0
FOCUS_KINDS = {"grammar", "vocabulary", "discourse"}
DEFAULT_FOCUS = ["present_perfect", "past_simple", "conditionals", "articles", "prepositions", "connectors"]
NEGLECT_DAYS = 10
FILLERS_HIGH = 4.0  # per minute; the fluency skill score is 50 there
DONE = ["finished", "evaluating", "evaluated", "failed"]

# Sessions per week -> the week's modes, in order. The check always comes last.
SLOTS: dict[int, list[str]] = {
    3: ["situation", "structures", "story"],
    4: ["situation", "structures", "news", "story"],
    5: ["situation", "structures", "news", "story", "situation"],
    6: ["situation", "structures", "news", "story", "situation", "free"],
}
# What a session done on its own (from Practicar) can count as.
ACCEPTS = {
    "situation": {"situation", "today"},
    "structures": {"structures"},
    "news": {"news", "free"},
    "story": {"story"},
    "free": {"free", "news"},
    "check": {"check"},
}
_SLOT_LABEL = {
    "situation": ("Situación de trabajo", "Work situation"),
    "structures": ("Estructuras", "Structures"),
    "news": ("Noticia del día", "News of the day"),
    "story": ("Historia 4/3/2", "4/3/2 story"),
    "free": ("Plática libre", "Free talk"),
    "check": ("Chequeo de la semana", "Weekly check"),
}
_DIFFICULTY_LABEL = {1: ("Con apoyo", "Supported"), 2: ("Normal", "Normal"), 3: ("Reto", "Challenge")}


def slot_label(mode: str) -> str:
    return tr(*_SLOT_LABEL[mode])


def difficulty_label(d: int) -> str:
    return tr(*_DIFFICULTY_LABEL[d])


# --- Levels and numbers ---------------------------------------------------------------------------


def sublevel(level: str | None) -> str | None:
    """A CEFR or CEFR-J level as a sub-level: "B1" -> "B1.1"."""
    if not level:
        return None
    if level in SUBLEVELS:
        return level
    return next((s for s in SUBLEVELS if s.startswith(level + ".")), None)


def next_level(level: str) -> str:
    i = SUBLEVELS.index(level) if level in SUBLEVELS else SUBLEVELS.index("B1.1")
    return SUBLEVELS[min(i + 1, len(SUBLEVELS) - 1)]


def _evaluated(db: Session, user_id, since: datetime | None = None, until: datetime | None = None, limit: int | None = None):
    """(session, evaluation) pairs with a done evaluation, newest first."""
    q = (
        select(PracticeSession, Evaluation)
        .join(Evaluation, Evaluation.session_id == PracticeSession.id)
        .where(PracticeSession.user_id == user_id, Evaluation.status == "done")
        .order_by(PracticeSession.created_at.desc())
    )
    if since is not None:
        q = q.where(PracticeSession.created_at >= since)
    if until is not None:
        q = q.where(PracticeSession.created_at < until)
    if limit:
        q = q.limit(limit)
    return db.execute(q).all()


def metrics(rows) -> dict[str, float] | None:
    """Average delivery numbers of some evaluated sessions (insufficient ones left out)."""
    vals: dict[str, list[float]] = {"wpm": [], "filler_per_min": [], "words_per_unit": []}
    for _, ev in rows:
        if ev.insufficient:
            continue
        d, caf = ev.delivery or {}, ev.caf or {}
        for k, src in (("wpm", d), ("filler_per_min", d), ("words_per_unit", caf)):
            v = src.get(k)
            if isinstance(v, (int, float)):
                vals[k].append(float(v))
    out = {k: round(mean(v), 2) for k, v in vals.items() if v}
    return out or None


def level_at_least(level: str, floor: str) -> bool:
    a, b = sublevel(level), sublevel(floor)
    return bool(a and b) and SUBLEVELS.index(a) >= SUBLEVELS.index(b)


def measured_level(db: Session, user_id) -> str | None:
    """The newest level the evaluator gave (never the declared one)."""
    for _, ev in _evaluated(db, user_id, limit=5):
        c = ev.content or {}
        lv = sublevel(c.get("level_cefrj")) or sublevel(c.get("level_estimate"))
        if lv:
            return lv
    return None


def latest_level(db: Session, profile: Profile) -> str:
    for _, ev in _evaluated(db, profile.user_id, limit=5):
        c = ev.content or {}
        lv = sublevel(c.get("level_cefrj")) or sublevel(c.get("level_estimate"))
        if lv:
            return lv
    return sublevel(profile.level_declared) or "B1.1"


def _scores(db: Session, user_id) -> dict[str, SkillScore]:
    return {s.skill_key: s for s in db.scalars(select(SkillScore).where(SkillScore.user_id == user_id))}


def _days_since(ts: datetime | None) -> float:
    return (now() - ts).total_seconds() / 86400 if ts else 0.0


# --- Cycle and week -------------------------------------------------------------------------------


def _pick_cycle_focus(db: Session, user_id, level: str) -> list[dict]:
    scores = _scores(db, user_id)
    weak = sorted(
        (s for s in scores.values() if BY_KEY.get(s.skill_key, {}).get("kind") in FOCUS_KINDS and s.score < MASTERED),
        key=lambda s: s.score,
    )
    keys = [s.skill_key for s in weak[:3]]
    for k in DEFAULT_FOCUS:
        if len(keys) >= 3:
            break
        if k not in keys and (k not in scores or scores[k].score < MASTERED):
            keys.append(k)
    return [{"key": k, "start": round(scores[k].score, 1) if k in scores else 0.0} for k in keys[:3]]


def _new_cycle(db: Session, profile: Profile, number: int) -> StudyCycle:
    level = latest_level(db, profile)
    c = StudyCycle(
        user_id=profile.user_id,
        number=number,
        start_level=level,
        target_level=next_level(level),
        focus_skills=_pick_cycle_focus(db, profile.user_id, level),
        baseline=metrics(_evaluated(db, profile.user_id, limit=3)),
        started_at=now(),
    )
    db.add(c)
    db.flush()
    return c


def _slots(profile: Profile) -> list[str]:
    n = min(6, max(3, profile.sessions_per_week or 4))
    return list(SLOTS[n])


def _choose_week_focus(db: Session, cycle: StudyCycle, previous: str | None) -> str:
    """The cycle skill that most needs it now: low score, long without practice. Never the same
    two weeks in a row when there is another option."""
    scores = _scores(db, cycle.user_id)
    keys = [f["key"] for f in cycle.focus_skills]
    open_ = [k for k in keys if k not in scores or scores[k].score < MASTERED] or keys

    def need(k: str) -> float:
        s = scores.get(k)
        if s is None:
            return 60.0
        return (100 - s.score) + min(30.0, 2 * _days_since(s.updated_at))

    ranked = sorted(open_, key=need, reverse=True)
    if previous and len(ranked) > 1 and ranked[0] == previous:
        return ranked[1]
    return ranked[0]


def _week_sessions(db: Session, week: StudyWeek) -> list[PracticeSession]:
    q = select(PracticeSession).where(
        PracticeSession.user_id == week.user_id,
        PracticeSession.status.in_(DONE),
        PracticeSession.mode != "diagnostic",
        PracticeSession.created_at >= week.started_at,
    )
    if week.closed_at:
        q = q.where(PracticeSession.created_at <= week.closed_at)
    return list(db.scalars(q.order_by(PracticeSession.created_at)))


@dataclass
class SlotState:
    mode: str
    status: str  # done | next | pending
    session_id: Any = None


@dataclass
class WeekState:
    week: StudyWeek
    slots: list[SlotState]
    check: SlotState
    sessions: list[PracticeSession] = field(default_factory=list)

    @property
    def done(self) -> int:
        return sum(1 for s in self.slots if s.status == "done")

    @property
    def next_mode(self) -> str:
        nxt = next((s for s in self.slots if s.status == "next"), None)
        return nxt.mode if nxt else "check"


def week_state(db: Session, week: StudyWeek) -> WeekState:
    """Which of the week's sessions are done. A session made for a slot fills that slot; one done
    on its own fills the first open slot of a matching mode, so practicing freely still counts."""
    sessions = _week_sessions(db, week)
    filled: list[Any] = [None] * len(week.slots)
    check_id = None
    loose = []
    for s in sessions:
        tag = (s.plan or {}).get("plan_slot")
        if s.mode == "check":
            check_id = check_id or s.id
        elif (s.plan or {}).get("week_id") == str(week.id) and isinstance(tag, int) and 0 <= tag < len(filled) and filled[tag] is None:
            filled[tag] = s.id
        else:
            loose.append(s)
    for s in loose:
        i = next((i for i, m in enumerate(week.slots) if filled[i] is None and s.mode in ACCEPTS.get(m, {m})), None)
        if i is not None:
            filled[i] = s.id
    slots, marked = [], False
    for m, sid in zip(week.slots, filled):
        if sid:
            slots.append(SlotState(m, "done", sid))
        elif not marked:
            slots.append(SlotState(m, "next"))
            marked = True
        else:
            slots.append(SlotState(m, "pending"))
    check = SlotState("check", "done" if check_id else ("next" if not marked else "pending"), check_id)
    return WeekState(week, slots, check, sessions)


def _new_week(db: Session, cycle: StudyCycle, profile: Profile, index: int, previous: str | None) -> StudyWeek:
    w = StudyWeek(
        user_id=cycle.user_id,
        cycle_id=cycle.id,
        index=index,
        focus=_choose_week_focus(db, cycle, previous),
        slots=_slots(profile),
        started_at=now(),
    )
    db.add(w)
    db.flush()
    return w


def current(db: Session, profile: Profile) -> tuple[StudyCycle, StudyWeek, WeekState]:
    """The open cycle and week, rolling over when the week's check is done. Flushes, doesn't commit."""
    cycle = db.scalars(
        select(StudyCycle).where(StudyCycle.user_id == profile.user_id, StudyCycle.status == "active").order_by(StudyCycle.created_at.desc())
    ).first()
    if cycle is None:
        last = db.scalars(select(StudyCycle).where(StudyCycle.user_id == profile.user_id).order_by(StudyCycle.number.desc())).first()
        cycle = _new_cycle(db, profile, (last.number + 1) if last else 1)
    week = db.scalars(select(StudyWeek).where(StudyWeek.cycle_id == cycle.id).order_by(StudyWeek.index.desc())).first()
    if week is None:
        week = _new_week(db, cycle, profile, 1, None)
    for _ in range(CYCLE_WEEKS + 1):  # at most one rollover of each kind per call
        st = week_state(db, week)
        if st.check.status != "done":
            break
        check = db.get(PracticeSession, st.check.session_id)
        week.closed_at = (check.ended_at or check.created_at) if check else now()
        if week.index >= CYCLE_WEEKS:
            cycle.status = "done"
            cycle.closed_at = week.closed_at
            cycle.result = goal_progress(db, cycle) | {"end_level": latest_level(db, profile)}
            db.flush()
            cycle = _new_cycle(db, profile, cycle.number + 1)
            week = _new_week(db, cycle, profile, 1, week.focus)
        else:
            week = _new_week(db, cycle, profile, week.index + 1, week.focus)
    else:
        st = week_state(db, week)
    # Until the week's first session, the focus follows the latest scores (the check's evaluation
    # may land after the week opened).
    if st.done == 0 and st.check.status != "done":
        week.focus = _choose_week_focus(db, cycle, _previous_focus(db, week))
        if (profile.sessions_per_week or 4) != len(week.slots):
            week.slots = _slots(profile)
            st = week_state(db, week)
    if cycle.baseline is None:
        cycle.baseline = metrics(_evaluated(db, profile.user_id, since=cycle.started_at, limit=3))
    db.flush()
    return cycle, week, st


def _previous_focus(db: Session, week: StudyWeek) -> str | None:
    prev = db.scalars(
        select(StudyWeek).where(StudyWeek.user_id == week.user_id, StudyWeek.id != week.id, StudyWeek.closed_at.is_not(None)).order_by(StudyWeek.closed_at.desc())
    ).first()
    return prev.focus if prev else None


# --- Adjusting ------------------------------------------------------------------------------------


def _focus_result(ev: Evaluation, focus: str) -> int | None:
    """The evaluator's 1-5 score for the focus skill in one session, if it judged it."""
    for sk in (ev.content or {}).get("skills", []) or []:
        if sk.get("key") == focus and isinstance(sk.get("score"), int):
            return sk["score"]
    return None


def difficulty(db: Session, cycle: StudyCycle, profile: Profile) -> int:
    """1 with support, 2 normal, 3 challenge. Replayed from the cycle's evaluations: two good results
    (4-5 of 5) on the session's focus in a row raise it, one poor result (1-2) lowers it."""
    d = 1 if "freeze" in (profile.comforts or []) else 2
    good = 0
    for s, ev in reversed(_evaluated(db, cycle.user_id, since=cycle.started_at)):
        focus = (s.plan or {}).get("focus")
        r = _focus_result(ev, focus) if focus else None
        if r is None:
            continue
        if r >= 4:
            good += 1
            if good >= 2:
                d, good = min(3, d + 1), 0
        elif r <= 2:
            d, good = max(1, d - 1), 0
    return d


def fillers_high(db: Session, user_id) -> bool:
    rows = _evaluated(db, user_id, limit=1)
    if not rows or rows[0][1].insufficient:
        return False
    v = (rows[0][1].delivery or {}).get("filler_per_min")
    return isinstance(v, (int, float)) and v >= FILLERS_HIGH


def neglected_skill(db: Session, user_id, exclude: set[str]) -> str | None:
    """A skill being practiced that hasn't come up in 10+ days."""
    cands = [
        s
        for s in _scores(db, user_id).values()
        if s.skill_key not in exclude
        and BY_KEY.get(s.skill_key, {}).get("kind") in FOCUS_KINDS
        and s.score < MASTERED
        and _days_since(s.updated_at) >= NEGLECT_DAYS
    ]
    cands.sort(key=lambda s: s.updated_at)
    return cands[0].skill_key if cands else None


def warmup(db: Session, user_id, limit: int = 2) -> list[dict]:
    """Due review items to weave into the talk."""
    items = db.scalars(
        select(ReviewItem)
        .where(ReviewItem.user_id == user_id, ReviewItem.status == "active", ReviewItem.due_at <= now())
        .order_by(ReviewItem.due_at)
        .limit(limit)
    )
    return [{"id": str(i.id), "said": i.said[:200], "better": i.better[:200]} for i in items]


def next_mode(db: Session, st: WeekState) -> tuple[str, int | None]:
    """The mode to propose and the slot it fills. Many filler words last time move the 4/3/2 story
    forward, since retelling is what builds fluency."""
    open_ = [(i, s.mode) for i, s in enumerate(st.slots) if s.status != "done"]
    if not open_:
        return "check", None
    if fillers_high(db, st.week.user_id):
        story = next(((i, m) for i, m in open_ if m == "story"), None)
        if story:
            return story[1], story[0]
    i, m = open_[0]
    return m, i


# --- Goal -----------------------------------------------------------------------------------------


def _part(start: float | None, current: float | None, target: float | None, lower_is_better: bool = False) -> float | None:
    if start is None or current is None or target is None:
        return None
    span = (start - target) if lower_is_better else (target - start)
    if span <= 0:
        return 1.0
    got = (start - current) if lower_is_better else (current - start)
    return max(0.0, min(1.0, got / span))


def goal_targets(cycle: StudyCycle) -> dict[str, float]:
    b = cycle.baseline or {}
    out = {}
    if b.get("filler_per_min") is not None:
        out["filler_per_min"] = round(max(0.5, b["filler_per_min"] * 0.75), 1)
    if b.get("wpm") is not None:
        out["wpm"] = round(b["wpm"] * 1.1)
    if b.get("words_per_unit") is not None:
        out["words_per_unit"] = round(b["words_per_unit"] * 1.1, 1)
    return out


def goal_progress(db: Session, cycle: StudyCycle) -> dict[str, Any]:
    """Each criterion as a 0-1 part; the goal's progress is their average."""
    scores = _scores(db, cycle.user_id)
    skills = []
    for f in cycle.focus_skills:
        sc = scores.get(f["key"])
        cur = round(sc.score, 1) if sc else None
        part = _part(f.get("start", 0.0), cur, MASTERED) if cur is not None else 0.0
        skills.append({"key": f["key"], "name": skill_name(f["key"], f["key"]), "score": cur, "part": round(part or 0.0, 2)})
    cur = metrics(_evaluated(db, cycle.user_id, since=cycle.started_at, until=cycle.closed_at, limit=3)) or {}
    b, t = cycle.baseline or {}, goal_targets(cycle)
    fillers = _part(b.get("filler_per_min"), cur.get("filler_per_min"), t.get("filler_per_min"), lower_is_better=True)
    flu = [p for p in (_part(b.get("wpm"), cur.get("wpm"), t.get("wpm")), _part(b.get("words_per_unit"), cur.get("words_per_unit"), t.get("words_per_unit"))) if p is not None]
    fluency = mean(flu) if flu else None
    parts = [s["part"] for s in skills] + [p if p is not None else 0.0 for p in (fillers, fluency)]
    progress = round(mean(parts), 2) if parts else 0.0
    return {
        "progress": progress,
        "met": all(p >= 1 for p in parts) and fillers is not None and fluency is not None,
        "skills": skills,
        "fillers": {"start": b.get("filler_per_min"), "now": cur.get("filler_per_min"), "target": t.get("filler_per_min"), "part": None if fillers is None else round(fillers, 2)},
        "fluency": {
            "wpm": {"start": b.get("wpm"), "now": cur.get("wpm"), "target": t.get("wpm")},
            "words_per_unit": {"start": b.get("words_per_unit"), "now": cur.get("words_per_unit"), "target": t.get("words_per_unit")},
            "part": None if fluency is None else round(fluency, 2),
        },
    }


def weekly_numbers(db: Session, user_id, weeks: list[StudyWeek]) -> list[dict]:
    """Per week: sessions done and the averages Progreso charts (fillers, wpm, words per unit)."""
    out = []
    for w in weeks:
        rows = _evaluated(db, user_id, since=w.started_at, until=w.closed_at)
        m = metrics(rows) or {}
        done = db.scalars(
            select(PracticeSession.id).where(
                PracticeSession.user_id == user_id,
                PracticeSession.status.in_(DONE),
                PracticeSession.created_at >= w.started_at,
                *([PracticeSession.created_at <= w.closed_at] if w.closed_at else []),
            )
        ).all()
        out.append({"index": w.index, "focus": w.focus, "focus_name": skill_name(w.focus), "sessions": len(done), "closed": w.closed_at is not None, **m})
    return out


# --- Plans ----------------------------------------------------------------------------------------


def decorate(db: Session, profile: Profile, plan: dict, *, mode: str, week_id: str | None, slot: int | None) -> dict:
    """Adds what the plan decides to a session's content: the week's focus as a target, the
    difficulty, due reviews to weave in and a neglected skill. Called when the session is created,
    so it is always built on the server."""
    if not week_id:
        return plan
    week = db.get(StudyWeek, _uuid(week_id))
    if week is None or week.user_id != profile.user_id or week.closed_at is not None:
        return plan
    cycle = db.get(StudyCycle, week.cycle_id)
    out = dict(plan)
    out["week_id"] = str(week.id)
    if slot is not None and 0 <= slot < len(week.slots):
        out["plan_slot"] = slot
    focus = week.focus
    if mode == "check":
        out["check_focus"] = BY_KEY.get(focus or "", {}).get("name_en", "the week's focus").lower()
        return out
    if focus and focus in BY_KEY:
        out["focus"] = focus
        name = BY_KEY[focus]["name_en"].lower()
        targets = list(out.get("targets") or [])
        if name not in targets:
            targets.append(name)
        other = neglected_skill(db, profile.user_id, {focus})
        if other and len(targets) < 3:
            targets.append(BY_KEY[other]["name_en"].lower())
            out["neglected"] = other
        out["targets"] = targets
    out["difficulty"] = difficulty(db, cycle, profile) if cycle else 2
    w = warmup(db, profile.user_id)
    if w:
        out["warmup"] = w
    return out


def _uuid(v: str):
    import uuid

    try:
        return uuid.UUID(str(v))
    except ValueError:
        return None


def slot_plan(db: Session, profile: Profile, week: StudyWeek, mode: str) -> dict:
    """The content for one slot before decoration."""
    role = profile.role or "professional"
    interests = profile.interests or []
    if mode == "structures":
        return scenarios.plan_for("structures", role=role, interests=interests, structure=week.focus)
    if mode == "check":
        name = BY_KEY.get(week.focus or "", {}).get("name_en", "the week's focus").lower()
        return {"title": "Chequeo de la semana", "check_focus": name}
    if mode == "news":
        from .routers.news import news_plan

        p = news_plan(db, profile, interests, None)
        return p if p is not None else scenarios.plan_for("free", role=role, interests=interests)
    if mode == "situation":
        from .personal import plan_from
        from .models import PersonalScenario

        mine = db.scalars(
            select(PersonalScenario)
            .where(PersonalScenario.user_id == profile.user_id, PersonalScenario.used_at.is_(None))
            .order_by(PersonalScenario.created_at.desc())
        ).all()
        pick = next((p for p in mine if week.focus in (p.skills or [])), mine[0] if mine else None)
        if pick:
            return plan_from(pick)
        p = scenarios.plan_for("situation", role=role, interests=interests, goals=profile.goals)
        p.pop("situation", None)  # a random pick, not one the learner chose
        return p
    return scenarios.plan_for(mode, role=role, interests=interests)
