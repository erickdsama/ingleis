"""Share situations between learners and installs: save, export, import, remove.
See shared_situations.py for the file format and where community templates live."""

import uuid
from typing import Any

from fastapi import APIRouter, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from .. import shared_situations as ss
from ..deps import DB, CurrentUser, api_error, get_owned
from ..models import PersonalScenario, Profile

router = APIRouter(tags=["templates"])


class SaveIn(BaseModel):
    custom: str = Field(min_length=8, max_length=300)


class ImportIn(BaseModel):
    # The template object, or the JSON text someone pasted.
    template: dict[str, Any] | str


def _item(p: PersonalScenario) -> dict:
    return {"id": f"personal:{p.id}", "title": p.title, "who": p.who_es, "minutes": p.minutes, "kind": p.model}


def _room(db, user) -> None:
    n = db.scalar(
        select(func.count()).select_from(PersonalScenario).where(PersonalScenario.user_id == user.id, PersonalScenario.model.in_(ss.SAVED_KINDS))
    )
    if (n or 0) >= ss.MAX_SAVED:
        raise api_error(409, "too_many_templates", f"You can keep up to {ss.MAX_SAVED} saved situations; remove one first")


def _row(db, user, source: str) -> PersonalScenario:
    try:
        return get_owned(db, PersonalScenario, uuid.UUID(source.removeprefix("personal:")), user, "Situation")
    except ValueError:
        raise api_error(404, "not_found", "Situation not found")


@router.post("/templates/save", status_code=201)
def save(body: SaveIn, user: CurrentUser, db: DB):
    """Keeps a situation the learner typed in the picker, so they can repeat it and share it."""
    _room(db, user)
    profile = db.get(Profile, user.id)
    p = ss.to_row(ss.from_custom(body.custom, (profile.role if profile else None) or ""), user.id, "mine")
    db.add(p)
    db.commit()
    return _item(p)


@router.post("/templates/import", status_code=201)
def import_template(body: ImportIn, user: CurrentUser, db: DB):
    try:
        t = ss.parse(body.template)
    except ValueError as e:
        raise api_error(422, "bad_template", str(e))
    _room(db, user)
    dup = db.scalar(
        select(PersonalScenario).where(
            PersonalScenario.user_id == user.id, PersonalScenario.model.in_(ss.SAVED_KINDS), PersonalScenario.scenario == t.scenario
        )
    )
    if dup:
        return _item(dup)
    p = ss.to_row(t, user.id, "import")
    db.add(p)
    db.commit()
    return _item(p)


@router.get("/templates/export")
def export(source: str, user: CurrentUser, db: DB):
    """The shareable file for a saved, imported, Claude-written or community situation."""
    if source.startswith("community:"):
        t = ss.community().get(source.removeprefix("community:"))
        if t is None:
            raise api_error(404, "not_found", "Template not found")
    else:
        profile = db.get(Profile, user.id)
        t = ss.from_row(_row(db, user, source), (profile.role if profile else None) or "")
    return ss.export(t)


@router.delete("/templates/{source}", status_code=204)
def remove(source: str, user: CurrentUser, db: DB):
    p = _row(db, user, source)
    if p.model not in ss.SAVED_KINDS:
        raise api_error(404, "not_found", "Situation not found")
    db.delete(p)
    db.commit()
    return Response(status_code=204)
