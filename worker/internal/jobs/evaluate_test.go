package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"

	"github.com/erickdsama/ingleis/worker/internal/audio"
	"github.com/erickdsama/ingleis/worker/internal/llm"
)

func TestMergeTurnsSplitsOnTutorAndGaps(t *testing.T) {
	tutor := []Turn{{Speaker: "tutor", TMs: 0, Text: "Tell me about your job"}, {Speaker: "tutor", TMs: 5000, Text: "Why?"}}
	words := []audio.Word{
		{Text: "I", StartMs: 2000, EndMs: 2100},
		{Text: "build", StartMs: 2100, EndMs: 2500},
		{Text: "APIs", StartMs: 2500, EndMs: 3000},
		{Text: "Because", StartMs: 6000, EndMs: 6400}, // after the tutor line at 5000
		{Text: "later", StartMs: 9000, EndMs: 9300},   // gap > 1.5 s
	}
	got := MergeTurns(tutor, words)
	want := []string{"tutor:Tell me about your job", "learner:I build APIs", "tutor:Why?", "learner:Because", "learner:later"}
	if len(got) != len(want) {
		t.Fatalf("got %d turns: %+v", len(got), got)
	}
	for i, w := range want {
		if g := got[i].Speaker + ":" + got[i].Text; g != w {
			t.Errorf("turn %d = %q, want %q", i, g, w)
		}
	}
}

func TestSanitize(t *testing.T) {
	turns := []Turn{{Speaker: "learner", TMs: 2000}, {Speaker: "tutor", TMs: 4000}, {Speaker: "learner", TMs: 6000}}
	c := Content{LevelEstimate: "B1"}
	c.Strength.TMs = 9000
	c.Corrections = []Correction{
		{TMs: 6500, Said: "I go yesterday", Better: "I went yesterday", Category: "grammar", Skill: "past_simple", Severity: 7},
		{TMs: 100, Said: "same", Better: "same", Skill: "articles"},
		{TMs: 2100, Said: "is important", Better: "it's important", Category: "weird", Skill: "made_up", Severity: 0},
	}
	c.Skills = []SkillScore{{Key: "past_simple", Score: 9}, {Key: "nope", Score: 3}, {Key: "past_simple", Score: 1}}
	c.CAF.ASUnits, c.CAF.ErrorFreeUnits = 10, 15
	if err := Sanitize(&c, turns, []string{"past_simple", "articles"}); err != nil {
		t.Fatal(err)
	}
	if c.Strength.TMs != 6000 {
		t.Errorf("strength t_ms = %d", c.Strength.TMs)
	}
	if len(c.Corrections) != 2 || c.Corrections[0].TMs != 6000 || c.Corrections[0].Severity != 3 {
		t.Errorf("corrections = %+v", c.Corrections)
	}
	if c.Corrections[1].Skill != "" || c.Corrections[1].Category != "grammar" || c.Corrections[1].Severity != 1 || c.Corrections[1].TMs != 2000 {
		t.Errorf("second correction = %+v", c.Corrections[1])
	}
	if len(c.Skills) != 1 || c.Skills[0].Score != 5 {
		t.Errorf("skills = %+v", c.Skills)
	}
	if c.CAF.ErrorFreeUnits != 10 {
		t.Errorf("error free = %d", c.CAF.ErrorFreeUnits)
	}
	c.LevelEstimate = "B9"
	if err := Sanitize(&c, turns, nil); err == nil {
		t.Error("expected invalid level error")
	}
}

func TestStorageKeyIsRelativeToAudioDir(t *testing.T) {
	for in, want := range map[string]string{
		"/data/audio/u1/s1/001-00000.webm":   "u1/s1/001-00000.webm",
		"./data/audio/u1/s1/001-00001.webm":  "u1/s1/001-00001.webm",
	} {
		if got := storageKey(in); got != want {
			t.Errorf("storageKey(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSchemaListsSkillsAndIsStrict(t *testing.T) {
	s := ContentSchema([]string{"past_simple", "articles"})
	b, _ := json.Marshal(s)
	txt := string(b)
	for _, want := range []string{`"enum":["past_simple","articles"]`, `"additionalProperties":false`, `"level_estimate"`} {
		if !strings.Contains(txt, want) {
			t.Errorf("schema missing %s", want)
		}
	}
	if strings.Contains(txt, "minimum") || strings.Contains(txt, "maxItems") {
		t.Error("structured outputs reject numeric bounds")
	}
}

// TestEvaluateEndToEnd runs the job against a real database (schema from the API's Alembic
// migrations), a fake audio service and the fake model. Set TEST_DATABASE_URL to run it.
func TestEvaluateEndToEnd(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	var gotReq map[string]any
	audioSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&gotReq)
		words := []audio.Word{}
		for i, txt := range strings.Fields("Yesterday I go to the office um and is very important I am engineer so we fixed it") {
			start := int64(3000 + i*400)
			if i >= 10 {
				start += 4000 // second learner line, after the tutor's question
			}
			words = append(words, audio.Word{Text: txt, StartMs: start, EndMs: start + 350})
		}
		_ = json.NewEncoder(w).Encode(audio.Result{
			DurationMs: 70_000, Words: words, Transcriber: "fake", EchoWords: 2,
			Metrics: audio.Delivery{SpeakingMs: 60_000, Words: len(words), WPM: 92, FillerPerMin: 1, Fillers: map[string]int{"um": 1}},
		})
	}))
	defer audioSrv.Close()

	mustExec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	mustExec(`TRUNCATE users, skills CASCADE`)
	for i, k := range []string{"past_simple", "subject_pronouns", "articles", "connectors", "fillers", "pauses"} {
		mustExec(`INSERT INTO skills (key, kind, cefr, name_es, name_en, position) VALUES ($1, 'grammar', 'A2', $1, $1, $2)`, k, i)
	}
	var uid, sid string
	if err := pool.QueryRow(ctx, `INSERT INTO users (id, email, password_hash, created_at) VALUES (gen_random_uuid(), 'w@example.com', 'x', now()) RETURNING id::text`).Scan(&uid); err != nil {
		t.Fatal(err)
	}
	mustExec(`INSERT INTO profiles (user_id, role, goals, comforts, level_declared, interests, ui_language, daily_minutes, updated_at)
	          VALUES ($1, 'backend developer', '["meetings","presentations"]', '["slow"]', 'B1', '[]', 'es', 15, now())`, uid)
	if err := pool.QueryRow(ctx, `
		INSERT INTO practice_sessions (id, user_id, mode, status, planned_minutes, plan, segments, active_ms, user_speech_ms, tutor_speech_ms, created_at)
		VALUES (gen_random_uuid(), $1, 'diagnostic', 'evaluating', 5, '{"title":"Diagnóstico"}', 1, 300000, 0, 0, now()) RETURNING id::text`, uid).Scan(&sid); err != nil {
		t.Fatal(err)
	}
	mustExec(`INSERT INTO evaluations (session_id, user_id, status, attempts, insufficient, created_at, updated_at) VALUES ($1, $2, 'queued', 0, false, now(), now())`, sid, uid)
	mustExec(`INSERT INTO audio_chunks (id, session_id, segment, seq, segment_start_ms, path, bytes, mime, created_at)
	          VALUES (gen_random_uuid(), $1, 1, 0, 0, $2, 10, 'audio/webm', now())`, sid, "/data/audio/"+uid+"/"+sid+"/001-00000.webm")
	for _, ev := range []struct {
		typ     string
		t       int64
		payload string
	}{
		{"tutor_speech_started", 0, `{}`},
		{"tutor_speech_stopped", 2500, `{}`},
		{"tutor_turn", 7000, `{"text":"Tell me about your job.","start_ms":0}`},
		{"tutor_speech_started", 7000, `{}`},
		{"tutor_speech_stopped", 9500, `{}`},
		{"tutor_turn", 12000, `{"text":"Why was it important?","start_ms":7000}`},
	} {
		mustExec(`INSERT INTO session_events (session_id, type, t_ms, payload, created_at) VALUES ($1, $2, $3, $4, now())`, sid, ev.typ, ev.t, ev.payload)
	}

	w := &EvaluateWorker{Pool: pool, Audio: audio.New(audioSrv.URL), LLM: llm.Fake{}, Model: "fake"}
	if err := w.evaluate(ctx, sid, 1, ""); err != nil {
		t.Fatal(err)
	}

	ex, _ := gotReq["exclude"].([]any)
	if len(ex) != 2 || gotReq["language"] != "en" {
		t.Errorf("audio request = %v", gotReq)
	}
	segs, _ := gotReq["segments"].([]any)
	files := segs[0].(map[string]any)["files"].([]any)
	if files[0] != uid+"/"+sid+"/001-00000.webm" {
		t.Errorf("file key = %v", files[0])
	}

	var status, evStatus, level string
	var cards, scores int
	var caf []byte
	_ = pool.QueryRow(ctx, `SELECT status FROM practice_sessions WHERE id = $1`, sid).Scan(&status)
	_ = pool.QueryRow(ctx, `SELECT status, caf FROM evaluations WHERE session_id = $1`, sid).Scan(&evStatus, &caf)
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM review_items WHERE session_id = $1`, sid).Scan(&cards)
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM skill_scores WHERE user_id = $1`, uid).Scan(&scores)
	_ = pool.QueryRow(ctx, `SELECT level_declared FROM profiles WHERE user_id = $1`, uid).Scan(&level)
	if status != "evaluated" || evStatus != "done" {
		t.Errorf("status = %s / %s", status, evStatus)
	}
	if cards != 3 {
		t.Errorf("review cards = %d, want 3", cards)
	}
	// past_simple, connectors (scored), subject_pronouns, articles (errors), fillers, pauses (audio).
	if scores != 6 {
		t.Errorf("skill scores = %d, want 6", scores)
	}
	if !strings.Contains(string(caf), `"accuracy": 0.6`) {
		t.Errorf("caf = %s", caf)
	}
	if level != "B1" {
		t.Errorf("level = %s", level)
	}

	// A stale job (already evaluated) does nothing.
	if err := w.evaluate(ctx, sid, 2, ""); err != nil {
		t.Fatal(err)
	}
	// No key of their own (and not the owner): fails at once with no_key, no retries.
	mustExec(`UPDATE practice_sessions SET status = 'evaluating' WHERE id = $1`, sid)
	mustExec(`UPDATE evaluations SET status = 'queued' WHERE session_id = $1`, sid)
	nk := &EvaluateWorker{Pool: pool, Audio: audio.New(audioSrv.URL), LLM: llm.Fake{}, Model: "fake",
		Clients: func(context.Context, string) (llm.Client, error) { return nil, llm.ErrNoKey }}
	job := &river.Job[EvaluateSessionArgs]{JobRow: &rivertype.JobRow{Attempt: 1, MaxAttempts: 3}, Args: EvaluateSessionArgs{SessionID: sid}}
	if err := nk.Work(ctx, job); !errors.Is(err, llm.ErrNoKey) {
		t.Fatalf("no key: err = %v", err)
	}
	var evErr string
	_ = pool.QueryRow(ctx, `SELECT status, error FROM evaluations WHERE session_id = $1`, sid).Scan(&evStatus, &evErr)
	if evStatus != "failed" || !strings.HasPrefix(evErr, "no_key") {
		t.Errorf("no key: %s / %s", evStatus, evErr)
	}
}

func TestSanitizeSublevel(t *testing.T) {
	for _, tc := range []struct{ level, sub, want string }{
		{"B1", "B1.2", "B1.2"},
		{"B1", "B2.1", "B1.1"}, // outside the main level
		{"A2", "", "A2.1"},
		{"C1", "C1", "C1"},
	} {
		c := Content{LevelEstimate: tc.level, LevelCEFRJ: tc.sub}
		if err := Sanitize(&c, nil, nil); err != nil {
			t.Fatal(err)
		}
		if c.LevelCEFRJ != tc.want {
			t.Errorf("%s/%s -> %s, want %s", tc.level, tc.sub, c.LevelCEFRJ, tc.want)
		}
	}
}
