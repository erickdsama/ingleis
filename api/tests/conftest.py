import os
import uuid

# Tests need a Postgres. `docker compose up -d db` exposes one on 127.0.0.1:5442.
os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://ingleis:ingleis@localhost:5442/ingleis_test")

os.environ.setdefault("QUEUE_BACKEND", "memory")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import Base, engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture
def db_reset():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield


@pytest.fixture
def api(db_reset):
    with TestClient(app) as c:
        yield c


def signup(c, email=None) -> dict:
    email = email or f"u{uuid.uuid4().hex[:8]}@example.com"
    r = c.post("/v1/auth/signup", json={"email": email, "password": "password123"})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def auth(api):
    return signup(api)
