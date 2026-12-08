package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/erickdsama/ingleis/worker/internal/audio"
	"github.com/erickdsama/ingleis/worker/internal/llm"
)

func words(start int64, text string) []audio.Word {
	var out []audio.Word
	for i, w := range strings.Fields(text) {
		s := start + int64(i)*400
		out = append(out, audio.Word{Text: w, StartMs: s, EndMs: s + 350})
	}
	return out
}

func TestMeetingTurnsKeepsRealPausesOnly(t *testing.T) {
	lines := []meetingLine{
		{Who: "other", StartMs: 0, EndMs: 3000, Text: "Any update on the release?"},
		{Who: "learner", StartMs: 3500, EndMs: 4600, Text: "Yes we finish", Words: words(3500, "Yes we finish")},
		// The learner pauses 2.5 s and goes on: one turn, and a real long pause.
		{Who: "learner", StartMs: 7100, EndMs: 7800, Text: "the tests", Words: words(7100, "the tests")},
		{Who: "other", StartMs: 9000, EndMs: 30000, Text: "Great, and the docs?"},
		// 21 s later, after someone else talked: not a pause.
		{Who: "learner", StartMs: 31000, EndMs: 31700, Text: "Tomorrow", Words: words(31000, "Tomorrow")},
	}
	turns, w, c := MeetingTurns(lines)
	got := []string{}
	for _, t := range turns {
		got = append(got, t.Speaker+":"+t.Text)
	}
	want := []string{"tutor:Any update on the release?", "learner:Yes we finish the tests", "tutor:Great, and the docs?", "learner:Tomorrow"}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("turns = %v", got)
	}
	if len(w) != 6 || w[5].StartMs != 31000 {
		t.Errorf("words = %+v", w)
	}
	// Gap kept inside the turn; set to otherSpeakerGapMs where someone else talked.
	if gap := c[3].StartMs - c[2].EndMs; gap != 7100-(3500+800+350) {
		t.Errorf("real pause = %d", gap)
	}
	if gap := c[5].StartMs - c[4].EndMs; gap != otherSpeakerGapMs {
		t.Errorf("other speaker gap = %d", gap)
	}
	if got := uncompact(w, c, c[5].StartMs+100); got != 31100 {
		t.Errorf("uncompact = %d", got)
	}
}

// Upload -> transcribe (voices, guess) -> learner picks (done by the API, simulated here) ->
// evaluation of their lines only.
func TestMeetingEndToEnd(t *testing.T) {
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

	var meetingReq, metricsReq map[string]any
	guess := 1
	audioSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/meeting":
			_ = json.NewDecoder(r.Body).Decode(&meetingReq)
			_ = json.NewEncoder(w).Encode(audio.MeetingResult{
				DurationMs: 600_000, Transcriber: "fake", Guess: &guess, Confident: true,
				Lines: []audio.MeetingLine{
					{StartMs: 0, EndMs: 3000, Text: "So what happened?", Speaker: 0, Words: words(0, "So what happened?")},
					{StartMs: 3500, EndMs: 9000, Text: "Yesterday I go to the office", Speaker: 1, Words: words(3500, "Yesterday I go to the office")},
				},
				Speakers: []audio.MeetingSpeaker{{ID: 0, TalkMs: 3000, Lines: 1}, {ID: 1, TalkMs: 5500, Lines: 1}},
			})
		case "/v1/metrics":
			_ = json.NewDecoder(r.Body).Decode(&metricsReq)
			_, _ = w.Write([]byte(`{"speaking_ms": 60000, "words": 120, "wpm": 110, "long_pauses": [], "fillers": {"um": 2}, "filler_total": 2, "filler_per_min": 2}`))
		default:
			http.NotFound(w, r)
		}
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
	var uid, practice, sid string
	if err := pool.QueryRow(ctx, `INSERT INTO users (id, email, password_hash, created_at) VALUES (gen_random_uuid(), 'm@example.com', 'x', now()) RETURNING id::text`).Scan(&uid); err != nil {
		t.Fatal(err)
	}
	mustExec(`INSERT INTO profiles (user_id, role, goals, comforts, level_declared, interests, ui_language, daily_minutes, updated_at)
	          VALUES ($1, 'backend developer', '["meetings","presentations"]', '["slow"]', 'B1', '[]', 'es', 15, now())`, uid)
	// One earlier practice session lends the learner's voice.
	if err := pool.QueryRow(ctx, `
		INSERT INTO practice_sessions (id, user_id, mode, status, planned_minutes, plan, segments, active_ms, user_speech_ms, tutor_speech_ms, created_at)
		VALUES (gen_random_uuid(), $1, 'free', 'evaluated', 15, '{}', 1, 600000, 0, 0, now()) RETURNING id::text`, uid).Scan(&practice); err != nil {
		t.Fatal(err)
	}
	mustExec(`INSERT INTO audio_chunks (id, session_id, segment, seq, segment_start_ms, path, bytes, mime, created_at)
	          VALUES (gen_random_uuid(), $1, 1, 0, 0, $2, 10, 'audio/webm', now())`, practice, "/data/audio/"+uid+"/"+practice+"/001-00000.webm")
	mustExec(`INSERT INTO session_events (session_id, type, t_ms, payload, created_at) VALUES ($1, 'tutor_speech_started', 0, '{}', now()), ($1, 'tutor_speech_stopped', 2000, '{}', now())`, practice)
	if err := pool.QueryRow(ctx, `
		INSERT INTO practice_sessions (id, user_id, mode, status, planned_minutes, plan, segments, active_ms, user_speech_ms, tutor_speech_ms, created_at)
		VALUES (gen_random_uuid(), $1, 'meeting', 'transcribing', 0, '{"title":"Standup"}', 0, 0, 0, 0, now()) RETURNING id::text`, uid).Scan(&sid); err != nil {
		t.Fatal(err)
	}
	key := uid + "/meetings/" + sid + ".m4a"
	mustExec(`INSERT INTO meetings (session_id, user_id, file_key, bytes, mime, duration_ms, confident, created_at) VALUES ($1, $2, $3, 100, 'audio/mp4', 0, false, now())`, sid, uid, key)

	tw := &TranscribeMeetingWorker{Pool: pool, Audio: audio.New(audioSrv.URL)}
	if err := tw.transcribe(ctx, sid); err != nil {
		t.Fatal(err)
	}
	if meetingReq["file"] != key {
		t.Errorf("meeting request = %v", meetingReq)
	}
	if p, _ := meetingReq["practice"].([]any); len(p) != 1 {
		t.Errorf("practice voice = %v", meetingReq["practice"])
	}
	if ex, _ := meetingReq["practice_exclude"].([]any); len(ex) != 1 {
		t.Errorf("practice exclude = %v", meetingReq["practice_exclude"])
	}
	var status string
	var g *int
	_ = pool.QueryRow(ctx, `SELECT s.status, m.guess FROM practice_sessions s JOIN meetings m ON m.session_id = s.id WHERE s.id = $1`, sid).Scan(&status, &g)
	if status != "choose_speaker" || g == nil || *g != 1 {
		t.Fatalf("after transcription: %s %v", status, g)
	}

	// What the API stores once the learner picks voice 1.
	kept := `[{"who":"other","start_ms":0,"end_ms":3000,"text":"So what happened?"},
	          {"who":"learner","start_ms":3500,"end_ms":9000,"text":"Yesterday I go to the office","words":` + func() string {
		b, _ := json.Marshal(words(3500, "Yesterday I go to the office"))
		return string(b)
	}() + `}]`
	mustExec(`UPDATE meetings SET lines = $2, chosen = '[1]', file_key = NULL WHERE session_id = $1`, sid, kept)
	mustExec(`UPDATE practice_sessions SET status = 'evaluating' WHERE id = $1`, sid)
	mustExec(`INSERT INTO evaluations (session_id, user_id, status, attempts, insufficient, created_at, updated_at) VALUES ($1, $2, 'queued', 0, false, now(), now())`, sid, uid)

	var prompt string
	ew := &EvaluateWorker{Pool: pool, Audio: audio.New(audioSrv.URL), LLM: spy{inner: llm.Fake{}, user: &prompt}, Model: "fake"}
	if err := ew.evaluate(ctx, sid, 1, ""); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(prompt, "OTHER: So what happened?") || !strings.Contains(prompt, "LEARNER: Yesterday I go to the office") {
		t.Errorf("prompt transcript:\n%s", prompt)
	}
	if ws, _ := metricsReq["words"].([]any); len(ws) != 6 {
		t.Errorf("metrics words = %v", metricsReq["words"])
	}
	var evStatus, version string
	var cards int
	_ = pool.QueryRow(ctx, `SELECT status FROM practice_sessions WHERE id = $1`, sid).Scan(&status)
	_ = pool.QueryRow(ctx, `SELECT status, prompt_version FROM evaluations WHERE session_id = $1`, sid).Scan(&evStatus, &version)
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM review_items WHERE session_id = $1`, sid).Scan(&cards)
	if status != "evaluated" || evStatus != "done" || version != MeetingPromptVersion || cards == 0 {
		t.Errorf("after evaluation: %s %s %s cards=%d", status, evStatus, version, cards)
	}
}

// spy records the user prompt.
type spy struct {
	inner llm.Client
	user  *string
}

func (s spy) Name() string { return s.inner.Name() }

func (s spy) Complete(ctx context.Context, req llm.Request) (*llm.Response, error) {
	*s.user = req.User
	return s.inner.Complete(ctx, req)
}
