"""Append-only JSON Lines store for phase 0. Postgres arrives with the MVP; lab results are few
and are meant to be read by a person, so one file per kind is enough."""

import json
import threading
from pathlib import Path
from typing import Any

_lock = threading.Lock()


class JsonlStore:
    def __init__(self, root: str):
        self.root = Path(root)

    def append(self, kind: str, record: dict[str, Any]) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        line = json.dumps(record, ensure_ascii=False)
        with _lock, open(self.root / f"{kind}.jsonl", "a", encoding="utf-8") as f:
            f.write(line + "\n")

    def read(self, kind: str) -> list[dict[str, Any]]:
        path = self.root / f"{kind}.jsonl"
        if not path.exists():
            return []
        out = []
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                try:
                    out.append(json.loads(line))
                except json.JSONDecodeError:
                    continue  # a half-written line after a crash: skip it
        return out
