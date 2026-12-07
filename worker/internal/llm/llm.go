// Package llm wraps the text model used for evaluations. The interface keeps the provider
// swappable and lets development run without an API key (Fake).
package llm

import (
	"context"
	"encoding/json"
	"errors"
)

// Request is one structured-output call: the reply must be JSON matching Schema.
type Request struct {
	System string
	User   string
	Schema map[string]any
	// Model overrides the client's default model for this call (cheap mode). Empty: the default.
	Model string
}

type Usage struct {
	Provider     string
	Model        string
	InputTokens  int64
	OutputTokens int64
}

type Response struct {
	JSON  json.RawMessage
	Usage Usage
}

type Client interface {
	Name() string
	Complete(ctx context.Context, req Request) (*Response, error)
}

// ErrNoKey: the learner has no key for the evaluator and the server's isn't theirs to use.
var ErrNoKey = errors.New("no_key: the learner has not added an Anthropic key")

// Factory returns the client for one learner's job (their own key, or the server's for the owner).
type Factory func(ctx context.Context, userID string) (Client, error)
