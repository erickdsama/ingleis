"""Interface language of the current request.

The web app sends `X-UI-Lang: es|en` on every call (the profile decides which one, see
`effective_language`). Labels the API writes for the screen go through `tr(es, en)`, so a
function deep in the planner does not need the language passed down.

Prompts for the voice partner and the evaluator are not affected: those are always English.
"""

from contextvars import ContextVar

LANGS = {"es", "en"}
# The interface switches itself to English when the evaluator measures this CEFR-J level.
ENGLISH_FROM = "B2.1"

_lang: ContextVar[str] = ContextVar("ui_lang", default="es")


def current() -> str:
    return _lang.get()


def tr(es: str, en: str) -> str:
    return en if _lang.get() == "en" else es


def pick(item: dict, field: str) -> str:
    """`item[field + "_en"]` in English when there is one, else `item[field]`."""
    if _lang.get() == "en":
        return item.get(f"{field}_en") or item.get(field) or ""
    return item.get(field) or ""


class LanguageMiddleware:
    """Pure ASGI, so the value reaches sync endpoints running in the thread pool."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        value = "es"
        for k, v in scope.get("headers", []):
            if k == b"x-ui-lang":
                value = v.decode("latin-1").strip().lower()[:2]
                break
        token = _lang.set(value if value in LANGS else "es")
        try:
            await self.app(scope, receive, send)
        finally:
            _lang.reset(token)
