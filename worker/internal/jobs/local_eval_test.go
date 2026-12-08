package jobs

import (
	"context"
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/erickdsama/ingleis/worker/internal/audio"
	"github.com/erickdsama/ingleis/worker/internal/llm"
)

// TestLocalEvaluationLive runs the real evaluation prompt and schema against a local model.
// It only runs when LOCAL_EVAL_URL points at an OpenAI-compatible server (CI's local-mode job):
//
//	LOCAL_EVAL_URL=http://localhost:11434/v1 LOCAL_LLM_MODEL=qwen3.5:9b go test ./internal/jobs -run LocalEvaluationLive -v
//
// LOCAL_EVAL_TRANSCRIPT may point at a JSON list of turns (the voice demo writes one);
// LOCAL_EVAL_OUT, if set, receives the sanitized result.
func TestLocalEvaluationLive(t *testing.T) {
	url := os.Getenv("LOCAL_EVAL_URL")
	if url == "" {
		t.Skip("LOCAL_EVAL_URL not set")
	}
	model := os.Getenv("LOCAL_LLM_MODEL")
	if model == "" {
		model = "qwen3.5:9b"
	}
	turns := []Turn{
		{Speaker: "tutor", TMs: 0, Text: "Hey! How's your week going so far?"},
		{Speaker: "learner", TMs: 4000, Text: "Hi, is going good. I am working in a new feature for our app this week."},
		{Speaker: "tutor", TMs: 11000, Text: "Nice, what kind of feature?"},
		{Speaker: "learner", TMs: 14000, Text: "Is a payment integration. We have many problems with the webhooks, they arrive two times sometimes, so, um, the customer receive two emails."},
		{Speaker: "tutor", TMs: 26000, Text: "Ouch. How are you going to fix that?"},
		{Speaker: "learner", TMs: 30000, Text: "I think we need to make the handler idempotent. We store the event ID and we check before to process it."},
		{Speaker: "tutor", TMs: 42000, Text: "That makes sense. Did you explain that to your team?"},
		{Speaker: "learner", TMs: 46000, Text: "Yesterday I explain this to my manager but I was very nervous and, eh, I don't remember the word."},
	}
	if p := os.Getenv("LOCAL_EVAL_TRANSCRIPT"); p != "" {
		raw, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(raw, &turns); err != nil {
			t.Fatal(err)
		}
	}
	skills := []string{"past_simple", "present_perfect", "subject_verb", "subject_pronouns", "articles", "prepositions",
		"questions", "word_order", "gerund_infinitive", "word_choice", "collocations", "work_vocabulary", "connectors", "structure", "fillers"}
	role, goal, level := "software developer", "work meetings", "B1"
	s := &sessionCtx{ID: "demo", Mode: "free", PlannedMinutes: 5, ActiveMs: 120_000, Role: &role, Goal: &goal, Level: &level, Plan: map[string]any{}}
	d := audio.Delivery{Fillers: map[string]int{"um": 1, "eh": 1}, SpeakingMs: 60_000}

	client := llm.NewOpenAICompat(url, model, "local", os.Getenv("LOCAL_EVAL_REASONING"))
	ctx, cancel := context.WithTimeout(context.Background(), 58*time.Minute)
	defer cancel()
	start := time.Now()
	resp, err := client.Complete(ctx, llm.Request{System: systemPrompt, User: BuildUserPrompt(s, turns, d, skills), Schema: ContentSchema(skills)})
	if err != nil {
		t.Fatal(err)
	}
	var c Content
	if err := json.Unmarshal(resp.JSON, &c); err != nil {
		t.Fatalf("schema mismatch: %v\n%s", err, resp.JSON)
	}
	if err := Sanitize(&c, turns, skills); err != nil {
		t.Fatalf("sanitize: %v\n%s", err, resp.JSON)
	}
	t.Logf("model %s, %d in / %d out tokens, %s", resp.Usage.Model, resp.Usage.InputTokens, resp.Usage.OutputTokens, time.Since(start).Round(time.Second))
	before := c.Corrections
	start = time.Now()
	c.Corrections, _ = VerifyCorrections(ctx, client, c.Corrections)
	t.Logf("verify pass: kept %d of %d corrections in %s", len(c.Corrections), len(before), time.Since(start).Round(time.Second))
	for _, x := range before {
		kept := false
		for _, y := range c.Corrections {
			kept = kept || (x.Said == y.Said && x.Better == y.Better)
		}
		t.Logf("  kept=%v  %q -> %q", kept, x.Said, x.Better)
	}
	out, _ := json.MarshalIndent(c, "", "  ")
	t.Logf("%s", out)
	if p := os.Getenv("LOCAL_EVAL_OUT"); p != "" {
		_ = os.WriteFile(p, out, 0o644)
	}
}
