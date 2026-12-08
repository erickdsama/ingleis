package jobs

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/erickdsama/ingleis/worker/internal/llm"
)

func TestCosmeticAndAnchor(t *testing.T) {
	turns := []Turn{
		{Speaker: "learner", TMs: 1000, Text: "I think we need to make the handler idempotent. We store the event ID and we check before to process it."},
		{Speaker: "tutor", TMs: 5000, Text: "Nice."},
		{Speaker: "learner", TMs: 9000, Text: "Okay, let me try again. We store every event ID, so if the same event arrives twice, we just ignore it."},
	}
	if !cosmetic("...we just ignore it.", "We just ignore it.") || !cosmetic("...and I don't remember the word.", "I don't remember the word.") {
		t.Fatal("punctuation / lead-in only should be cosmetic")
	}
	if cosmetic("Yesterday I explain this", "Yesterday I explained this") {
		t.Fatal("a tense fix is not cosmetic")
	}
	if tm, ok := anchorQuote("We store the event ID...", 9000, turns); !ok || tm != 1000 {
		t.Fatalf("quote should move to the line that has it, got %d %v", tm, ok)
	}
	if _, ok := anchorQuote("We save all the IDs in Redis", 9000, turns); ok {
		t.Fatal("something the learner never said must not anchor")
	}
}

type verifyStub struct{ wrong map[string]bool }

func (verifyStub) Name() string { return "local" }
func (v verifyStub) Complete(_ context.Context, r llm.Request) (*llm.Response, error) {
	for said, wrong := range v.wrong {
		if strings.Contains(r.User, said) {
			b, _ := json.Marshal(map[string]bool{"is_mistake": wrong})
			return &llm.Response{JSON: b, Usage: llm.Usage{Provider: "local", Model: "local/m", InputTokens: 100, OutputTokens: 5}}, nil
		}
	}
	return &llm.Response{JSON: json.RawMessage(`{"oops":1}`)}, nil
}

func TestVerifyCorrections(t *testing.T) {
	cs := []Correction{
		{Said: "Yesterday I explain this", Better: "Yesterday I explained this"},
		{Said: "We store the event ID", Better: "We store every event ID"},
		{Said: "unclear answer", Better: "x"},
	}
	stub := verifyStub{wrong: map[string]bool{"Yesterday I explain this": true, "We store the event ID": false}}
	keep, u := VerifyCorrections(context.Background(), stub, cs)
	if len(keep) != 2 || keep[0].Said != "Yesterday I explain this" || keep[1].Said != "unclear answer" {
		t.Fatalf("kept %+v", keep)
	}
	if u.InputTokens != 200 || u.Model != "local/m" {
		t.Fatalf("usage %+v", u)
	}
}
