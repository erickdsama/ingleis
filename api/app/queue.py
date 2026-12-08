"""Background jobs. The Python API only inserts them; the Go worker (River on Postgres) runs them.

Job kinds and their JSON args are a contract shared with worker/internal/jobs/args.go.
Inserts happen inside the caller's transaction, so a job exists only if the state change committed.
"""

import json
from dataclasses import asdict, dataclass

import riverqueue
from riverqueue.driver import riversqlalchemy
from sqlalchemy.orm import Session

from .config import get_settings


@dataclass
class EvaluateSessionArgs:
    session_id: str
    cheap: bool = False
    kind: str = "evaluate_session"

    def to_json(self) -> str:
        return json.dumps({"session_id": self.session_id, **({"cheap": True} if self.cheap else {})})


# With QUEUE_BACKEND=memory (tests), jobs land here instead of River's tables.
memory_jobs: list[dict] = []


def enqueue(db: Session, args) -> None:
    if get_settings().queue_backend == "memory":
        memory_jobs.append({"kind": args.kind, **{k: v for k, v in asdict(args).items() if k != "kind"}})
        return
    client = riverqueue.Client(riversqlalchemy.Driver(db.get_bind()))
    client.insert_tx(
        db.connection(),
        args,
        insert_opts=riverqueue.InsertOpts(
            max_attempts=4,
            # One pending job per session; a finished one can be re-run (retry after a failure).
            unique_opts=riverqueue.UniqueOpts(
                by_args=True,
                by_state=[
                    riverqueue.JobState.AVAILABLE,
                    riverqueue.JobState.PENDING,
                    riverqueue.JobState.RUNNING,
                    riverqueue.JobState.RETRYABLE,
                    riverqueue.JobState.SCHEDULED,
                ],
            ),
        ),
    )


@dataclass
class PlanScenariosArgs:
    user_id: str
    kind: str = "plan_scenarios"

    def to_json(self) -> str:
        return json.dumps({"user_id": self.user_id})


@dataclass
class TranscribeMeetingArgs:
    """An uploaded meeting: transcribe it and split it into voices (the slow part, on the worker)."""

    session_id: str
    kind: str = "transcribe_meeting"

    def to_json(self) -> str:
        return json.dumps({"session_id": self.session_id})
