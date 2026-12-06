# Worker (Go)

Runs background jobs from Postgres with [River](https://riverqueue.com). The API only inserts
jobs (`api/app/queue.py`); job kinds and arguments are shared with `internal/jobs/args.go`.

```
worker migrate   create River's tables (compose runs this before the API starts)
worker           process jobs
```

## evaluate_session

1. Loads the session, the learner's profile and the audio chunks the browser uploaded.
2. Sends the chunks to the audio service (`../audio`) with the time ranges when the tutor was
   speaking, so words the mic picked up from the speaker are dropped.
3. Merges the learner's words into lines, interleaved with the tutor's lines.
4. With less than 45 s of learner speech: saves the metrics only (`insufficient`).
5. Otherwise asks Claude (`claude-opus-5-5`, structured JSON output, server-side refusal
   fallback) for corrections tagged with skill keys from the `skills` table, skill scores, a
   CEFR estimate, AS-unit counts and next steps. Prompt: `internal/jobs/prompt.go` (`eval-v1`).
6. In one transaction: the evaluation, the 3 most useful corrections as review cards, smoothed
   skill scores (plus fillers and pauses from the audio), the level after a diagnostic, usage
   records, and the session moves to `evaluated`. After the last failed attempt it moves to
   `failed` and the learner can retry.

| Env | Default |
| --- | --- |
| `DATABASE_URL` | `postgres://ingleis:ingleis@localhost:5442/ingleis` |
| `AUDIO_URL` | `http://localhost:8090` |
| `ANTHROPIC_API_KEY` | unset: fake evaluator |
| `EVAL_MODEL` | `claude-opus-5-5` |

Tests: `go test ./...`. The end-to-end job test needs a database migrated by the API's Alembic:
`TEST_DATABASE_URL=postgres://ingleis:ingleis@localhost:5442/ingleis_test go test ./...`.
