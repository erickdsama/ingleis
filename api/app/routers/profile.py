from fastapi import APIRouter

from .. import catalog, planner
from ..deps import DB, CurrentUser
from ..models import Profile, User, utcnow
from ..schemas import ProfileIn, ProfileOut, TodayOut

router = APIRouter(tags=["profile"])


def _profile(db, user: User) -> Profile:
    p = db.get(Profile, user.id)
    if p is None:  # accounts created before profiles existed
        p = Profile(user_id=user.id, interests=[])
        db.add(p)
        db.flush()
    return p


def _out(p: Profile) -> ProfileOut:
    return ProfileOut.model_validate(p, from_attributes=True).model_copy(update={"onboarded": p.onboarded_at is not None})


@router.get("/onboarding/options")
def onboarding_options():
    return catalog.options()


@router.get("/profile", response_model=ProfileOut)
def get_profile(user: CurrentUser, db: DB):
    p = _profile(db, user)
    db.commit()
    return _out(p)


@router.patch("/profile", response_model=ProfileOut)
def update_profile(body: ProfileIn, user: CurrentUser, db: DB):
    p = _profile(db, user)
    for field, value in body.model_dump(exclude_unset=True, exclude={"finish_onboarding"}).items():
        setattr(p, field, value)
    if body.goal and body.goal != "other":
        p.goal_detail = None
    if body.finish_onboarding and p.onboarded_at is None:
        p.onboarded_at = utcnow()
    db.commit()
    return _out(p)


@router.get("/today", response_model=TodayOut)
def today(user: CurrentUser, db: DB):
    return planner.today(db, _profile(db, user))
