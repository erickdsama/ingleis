from fastapi import APIRouter
from sqlalchemy import func, select

from ..config import get_settings
from ..deps import DB, CurrentUser, api_error
from ..models import Profile, User
from ..schemas import LoginIn, SignupIn, TokenOut, UserOut
from ..security import create_token, hash_password, verify_password

router = APIRouter(tags=["auth"])


@router.post("/auth/signup", response_model=TokenOut, status_code=201)
def signup(body: SignupIn, db: DB):
    if not get_settings().signups_open:
        raise api_error(403, "signups_closed", "Sign-ups are closed on this server")
    email = body.email.lower()
    if db.scalar(select(User).where(func.lower(User.email) == email)):
        raise api_error(409, "email_taken", "An account with this email already exists")
    # The first account on a server is its owner and may use the server's keys; the rest bring
    # their own (app/keys.py).
    first = db.scalar(select(User.id).where(User.server_keys.is_(True)).limit(1)) is None
    user = User(email=email, password_hash=hash_password(body.password), name=body.name, server_keys=first)
    db.add(user)
    db.flush()
    db.add(Profile(user_id=user.id, interests=[]))
    db.commit()
    return TokenOut(access_token=create_token(user.id))


@router.post("/auth/login", response_model=TokenOut)
def login(body: LoginIn, db: DB):
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.lower()))
    if not user or not verify_password(body.password, user.password_hash):
        raise api_error(401, "bad_credentials", "Wrong email or password")
    return TokenOut(access_token=create_token(user.id))


@router.get("/me", response_model=UserOut)
def me(user: CurrentUser):
    return user


@router.delete("/me", status_code=204)
def delete_me(user: CurrentUser, db: DB):
    """Deletes the account and everything under it (rows cascade)."""
    db.delete(user)
    db.commit()
