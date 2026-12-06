package jobs

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"

	"github.com/erickdsama/ingleis/worker/internal/llm"
)

func TestSanitizeScenarios(t *testing.T) {
	skills := []string{"present_perfect", "articles"}
	in := []Scenario{
		{Title: "  Explain   the outage ", WhoES: "Tu jefa", Minutes: 13, Scenario: "You are...", Skills: []string{"present_perfect", "nope", "present_perfect"}},
		{Title: "", Scenario: "dropped: no title"},
		{Title: strings.Repeat("x", 90), WhoES: "a", Minutes: 99, Scenario: "ok", Skills: nil},
	}
	out := SanitizeScenarios(in, skills)
	if len(out) != 2 {
		t.Fatalf("got %d", len(out))
	}
	if out[0].Title != "Explain the outage" || out[0].Minutes != 15 || len(out[0].Skills) != 1 {
		t.Errorf("first = %+v", out[0])
	}
	if len([]rune(out[1].Title)) != 60 || out[1].Minutes != 20 || out[1].Skills == nil {
		t.Errorf("second = %+v", out[1])
	}
}

func TestScenarioPromptTagsLearnerData(t *testing.T) {
	p := BuildScenarioPrompt(learnerCtx{Role: "nurse", Slips: []slip{{Said: "I work here since 2022", Better: "I've worked here since 2022", Skill: "present_perfect"}}, Recent: []string{"Old one"}}, []string{"present_perfect"})
	for _, want := range []string{"<learner>", "role: nurse", `said "I work here since 2022"`, "</learner>", "Already written (don't repeat): Old one"} {
		if !strings.Contains(p, want) {
			t.Errorf("prompt lacks %q:\n%s", want, p)
		}
	}
	sch := ScenarioSchema([]string{"a"})
	if sch["additionalProperties"] != false {
		t.Error("schema must be strict")
	}
}

type stubLLM struct {
	reply string
	req   llm.Request
}

func (s *stubLLM) Name() string { return "anthropic" }
func (s *stubLLM) Complete(_ context.Context, r llm.Request) (*llm.Response, error) {
	s.req = r
	return &llm.Response{JSON: json.RawMessage(s.reply), Usage: llm.Usage{Provider: "anthropic", Model: "claude-sonnet-5-5", InputTokens: 1200, OutputTokens: 800}}, nil
}

func TestPlanScenariosEndToEnd(t *testing.T) {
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
	mustExec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	mustExec(`TRUNCATE users, skills CASCADE`)
	mustExec(`INSERT INTO skills (key, kind, cefr, name_es, name_en, position) VALUES ('present_perfect', 'grammar', 'B1', 'Present perfect', 'Present perfect', 0)`)
	var uid string
	if err := pool.QueryRow(ctx, `INSERT INTO users (id, email, password_hash, created_at) VALUES (gen_random_uuid(), 'p@x.io', 'x', now()) RETURNING id`).Scan(&uid); err != nil {
		t.Fatal(err)
	}
	mustExec(`INSERT INTO profiles (user_id, role, interests, ui_language, daily_minutes, updated_at) VALUES ($1, 'backend developer', '["technology"]', 'es', 15, now())`, uid)
	mustExec(`INSERT INTO skill_scores (user_id, skill_key, score, samples, errors, updated_at) VALUES ($1, 'present_perfect', 30, 2, 2, now())`, uid)
	mustExec(`INSERT INTO review_items (id, user_id, skill_key, category, said, better, why, t_ms, severity, status, step, reps, lapses, due_at, created_at)
	          VALUES (gen_random_uuid(), $1, 'present_perfect', 'grammar', 'I work here since 2022', 'I''ve worked here since 2022', 'x', 0, 2, 'active', 0, 0, 0, now(), now())`, uid)

	stub := &stubLLM{reply: `{"scenarios":[{"title":"The API has been down","who_es":"Tu líder · quiere saber desde cuándo","minutes":15,"scenario":"You are the team lead...","skills":["present_perfect"]}]}`}
	w := &PlanScenariosWorker{Pool: pool, LLM: stub, Model: "claude-sonnet-5-5"}
	if err := w.Work(ctx, &river.Job[PlanScenariosArgs]{JobRow: &rivertype.JobRow{}, Args: PlanScenariosArgs{UserID: uid}}); err != nil {
		t.Fatal(err)
	}
	if stub.req.Model != "claude-sonnet-5-5" || !strings.Contains(stub.req.User, "backend developer") || !strings.Contains(stub.req.User, "I work here since 2022") {
		t.Errorf("request = %+v", stub.req)
	}
	var n, tokens int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM personal_scenarios WHERE user_id = $1`, uid).Scan(&n)
	_ = pool.QueryRow(ctx, `SELECT COALESCE(sum(quantity), 0) FROM usage_records WHERE user_id = $1 AND session_id IS NULL`, uid).Scan(&tokens)
	if n != 1 || tokens != 2000 {
		t.Errorf("scenarios = %d, tokens = %d", n, tokens)
	}
}
