import uuid
from typing import Annotated, TypeVar

from fastapi import Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import get_db
from .models import User
from .security import decode_token

DB = Annotated[Session, Depends(get_db)]


def api_error(status: int, code: str, message: str = "") -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


def current_user(db: DB, authorization: Annotated[str | None, Header()] = None) -> User:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise api_error(401, "unauthenticated", "Missing bearer token")
    user_id = decode_token(authorization.split(" ", 1)[1])
    user = db.get(User, user_id) if user_id else None
    if not user:
        raise api_error(401, "unauthenticated", "Invalid or expired token")
    return user


CurrentUser = Annotated[User, Depends(current_user)]

T = TypeVar("T")


def get_owned(db: Session, model: type[T], obj_id: uuid.UUID, user: User, what: str) -> T:
    """Fetch a row only if it belongs to the user. Other users' rows look exactly like missing ones."""
    obj = db.scalar(select(model).where(model.id == obj_id, model.user_id == user.id))  # type: ignore[attr-defined]
    if obj is None:
        raise api_error(404, "not_found", f"{what} not found")
    return obj
