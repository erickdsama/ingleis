from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import get_settings
from .db import SessionLocal
from .i18n import LanguageMiddleware
from .routers import auth, lab, meetings, news, plan, profile, progress, sessions, shadowing, templates
from .skills import seed


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # The skill map lives in code (app/skills.py); the worker reads it from the table.
    with SessionLocal() as db:
        seed(db)
    yield


app = FastAPI(title="Ingleis API", version="0.3.0", lifespan=lifespan)
app.add_middleware(LanguageMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

for r in (auth.router, profile.router, sessions.router, progress.router, plan.router, news.router, meetings.router, shadowing.router, templates.router, lab.router):
    app.include_router(r, prefix="/v1")


@app.get("/v1/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
