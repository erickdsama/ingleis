package llm

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestOpenAICompat(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			t.Fatalf("path %s", r.URL.Path)
		}
		_ = json.NewDecoder(r.Body).Decode(&got)
		_, _ = w.Write([]byte(`{"model":"qwen3.5:9b","choices":[{"message":{"content":"<think>hm</think>Sure! {\"ok\": true}"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1200,"completion_tokens":300}}`))
	}))
	defer srv.Close()

	c := NewOpenAICompat(srv.URL+"/v1/", "qwen3.5:9b", "local", "none")
	resp, err := c.Complete(context.Background(), Request{System: "sys", User: "u", Schema: map[string]any{"type": "object"}, Model: "claude-sonnet-5-5"})
	if err != nil {
		t.Fatal(err)
	}
	if string(resp.JSON) != `{"ok": true}` {
		t.Fatalf("json %s", resp.JSON)
	}
	if resp.Usage.Model != "local/qwen3.5:9b" || resp.Usage.InputTokens != 1200 || resp.Usage.OutputTokens != 300 {
		t.Fatalf("usage %+v", resp.Usage)
	}
	if got["model"] != "qwen3.5:9b" || got["reasoning_effort"] != "none" {
		t.Fatalf("request %v", got)
	}
	rf := got["response_format"].(map[string]any)
	if rf["type"] != "json_schema" {
		t.Fatalf("response_format %v", rf)
	}
}

func TestOpenAICompatErrors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"cut"},"finish_reason":"length"}]}`))
	}))
	defer srv.Close()
	_, err := NewOpenAICompat(srv.URL, "m", "", "").Complete(context.Background(), Request{Schema: map[string]any{}})
	if err == nil {
		t.Fatal("want error for truncated output")
	}
}
