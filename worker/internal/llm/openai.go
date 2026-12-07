package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// OpenAICompat calls any OpenAI-compatible chat endpoint (Ollama, llama.cpp server, LM Studio,
// vLLM) with a JSON-schema response format. It is the evaluator in free mode (LLM_PROVIDER=local):
// everything stays on the machine and nothing is billed. Usage is reported as "local/<model>" so
// the monthly budget counts it as free.
type OpenAICompat struct {
	BaseURL   string // e.g. http://ollama:11434/v1
	Model     string // e.g. qwen3.5:9b
	APIKey    string
	Reasoning string // reasoning_effort; empty: let the model decide
	HTTP      *http.Client
}

func NewOpenAICompat(baseURL, model, apiKey, reasoning string) *OpenAICompat {
	timeout := 15 * time.Minute
	if m, err := strconv.Atoi(os.Getenv("LOCAL_EVAL_TIMEOUT_MIN")); err == nil && m > 0 {
		timeout = time.Duration(m) * time.Minute
	}
	return &OpenAICompat{
		BaseURL:   strings.TrimRight(baseURL, "/"),
		Model:     model,
		APIKey:    apiKey,
		Reasoning: reasoning,
		// Local models on a modest GPU can take minutes on a long session (LOCAL_EVAL_TIMEOUT_MIN).
		HTTP: &http.Client{Timeout: timeout},
	}
}

func (c *OpenAICompat) Name() string { return "local" }

var thinkBlock = regexp.MustCompile(`(?s)<think>.*?</think>`)

// extractJSON returns the first JSON object in s: small models sometimes wrap it in prose or a
// code fence even with a response format.
func extractJSON(s string) string {
	s = strings.TrimSpace(thinkBlock.ReplaceAllString(s, ""))
	if json.Valid([]byte(s)) {
		return s
	}
	start := strings.Index(s, "{")
	end := strings.LastIndex(s, "}")
	if start >= 0 && end > start && json.Valid([]byte(s[start:end+1])) {
		return s[start : end+1]
	}
	return ""
}

// Complete ignores req.Model: the Claude model names used for cheap mode mean nothing here.
func (c *OpenAICompat) Complete(ctx context.Context, req Request) (*Response, error) {
	schema, _ := json.Marshal(req.Schema)
	body := map[string]any{
		"model": c.Model,
		"messages": []map[string]string{
			{"role": "system", "content": req.System + "\n\nReply with one JSON object that matches this JSON schema, and nothing else:\n" + string(schema)},
			{"role": "user", "content": req.User},
		},
		"response_format": map[string]any{
			"type":        "json_schema",
			"json_schema": map[string]any{"name": "result", "schema": req.Schema, "strict": true},
		},
		"temperature": 0.2,
		"stream":      false,
	}
	if c.Reasoning != "" {
		body["reasoning_effort"] = c.Reasoning
	}
	raw, _ := json.Marshal(body)
	hreq, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/chat/completions", bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	hreq.Header.Set("Content-Type", "application/json")
	if c.APIKey != "" {
		hreq.Header.Set("Authorization", "Bearer "+c.APIKey)
	}
	res, err := c.HTTP.Do(hreq)
	if err != nil {
		return nil, fmt.Errorf("local llm: %w", err)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if res.StatusCode >= 400 {
		snippet := string(data)
		if len(snippet) > 300 {
			snippet = snippet[:300]
		}
		return nil, fmt.Errorf("local llm %d: %s", res.StatusCode, snippet)
	}
	var out struct {
		Model   string `json:"model"`
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
			FinishReason string `json:"finish_reason"`
		} `json:"choices"`
		Usage struct {
			PromptTokens     int64 `json:"prompt_tokens"`
			CompletionTokens int64 `json:"completion_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return nil, fmt.Errorf("local llm: bad response: %w", err)
	}
	usage := Usage{Provider: "local", Model: "local/" + c.Model, InputTokens: out.Usage.PromptTokens, OutputTokens: out.Usage.CompletionTokens}
	if len(out.Choices) == 0 {
		return &Response{Usage: usage}, fmt.Errorf("local llm returned no choices")
	}
	text := extractJSON(out.Choices[0].Message.Content)
	if text == "" {
		if out.Choices[0].FinishReason == "length" {
			return &Response{Usage: usage}, fmt.Errorf("local llm output truncated (raise the model's context, e.g. OLLAMA_CONTEXT_LENGTH)")
		}
		return &Response{Usage: usage}, fmt.Errorf("local llm returned invalid JSON")
	}
	return &Response{JSON: json.RawMessage(text), Usage: usage}, nil
}
