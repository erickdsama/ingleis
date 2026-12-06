package llm

import (
	"context"
	"encoding/json"
)

// Fake returns a deterministic evaluation for development and tests (no API key needed).
// It reads Hints from the context so its timestamps point at real learner turns.
type Fake struct{}

// Hints carries what the fake needs; the real provider ignores it.
type Hints struct {
	TurnTimes []int64
	Quotes    []string
}

type hintsKey struct{}

func WithHints(ctx context.Context, h Hints) context.Context {
	return context.WithValue(ctx, hintsKey{}, h)
}

func (Fake) Name() string { return "fake" }

func (Fake) Complete(ctx context.Context, _ Request) (*Response, error) {
	h, _ := ctx.Value(hintsKey{}).(Hints)
	pick := func(i int) (int64, string) {
		if len(h.TurnTimes) == 0 {
			return 0, ""
		}
		i = i % len(h.TurnTimes)
		return h.TurnTimes[i], h.Quotes[i]
	}
	t0, q0 := pick(0)
	t1, q1 := pick(1)
	t2, q2 := pick(2)
	out := map[string]any{
		"summary_es":     "Evaluación simulada (modo desarrollo, sin modelo). Con ANTHROPIC_API_KEY verás la real.",
		"level_estimate": "B1",
		"level_cefrj":    "B1.1",
		"strength":       map[string]any{"t_ms": t0, "quote": q0, "note_es": "Explicaste la idea completa sin detenerte."},
		"corrections": []map[string]any{
			{"t_ms": t0, "said": q0, "better": "Yesterday I went to the office.", "category": "grammar", "skill": "past_simple", "why_es": "Algo que ya terminó va en pasado: go → went.", "severity": 3},
			{"t_ms": t1, "said": q1, "better": "It is very important.", "category": "grammar", "skill": "subject_pronouns", "why_es": "En inglés la oración siempre lleva sujeto: it is.", "severity": 2},
			{"t_ms": t2, "said": q2, "better": "I am an engineer.", "category": "grammar", "skill": "articles", "why_es": "Las profesiones llevan a / an.", "severity": 2},
		},
		"skills": []map[string]any{
			{"key": "past_simple", "score": 2, "evidence_es": "Usaste presente para cosas pasadas."},
			{"key": "connectors", "score": 4, "evidence_es": "Uniste ideas con because y so."},
		},
		"next_steps_es": []string{"Practica contar lo que hiciste ayer en pasado.", "Empieza cada oración con su sujeto."},
		"caf":           map[string]any{"as_units": 20, "error_free_units": 12, "clauses": 28},
	}
	b, _ := json.Marshal(out)
	return &Response{JSON: b, Usage: Usage{Provider: "fake", Model: "fake"}}, nil
}
