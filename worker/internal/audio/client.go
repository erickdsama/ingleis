// Package audio calls the Rust audio service (transcript + delivery metrics).
package audio

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

type Segment struct {
	StartMs int64    `json:"start_ms"`
	Files   []string `json:"files"`
}

// Range is a stretch of the session timeline (ms), e.g. when the tutor was speaking.
type Range struct {
	StartMs int64 `json:"start_ms"`
	EndMs   int64 `json:"end_ms"`
}

type Word struct {
	Text    string  `json:"text"`
	StartMs int64   `json:"start_ms"`
	EndMs   int64   `json:"end_ms"`
	Prob    float32 `json:"prob"`
}

type Pause struct {
	StartMs    int64 `json:"start_ms"`
	DurationMs int64 `json:"duration_ms"`
}

type Delivery struct {
	SpeakingMs   int64          `json:"speaking_ms"`
	Words        int            `json:"words"`
	WPM          float64        `json:"wpm"`
	LongPauses   []Pause        `json:"long_pauses"`
	Fillers      map[string]int `json:"fillers"`
	FillerTotal  int            `json:"filler_total"`
	FillerPerMin float64        `json:"filler_per_min"`
}

type Result struct {
	DurationMs  int64    `json:"duration_ms"`
	Words       []Word   `json:"words"`
	Metrics     Delivery `json:"metrics"`
	Waveform    []int    `json:"waveform"`
	Transcriber string   `json:"transcriber"`
	EchoWords   int      `json:"echo_words"`
}

type Client struct {
	BaseURL string
	HTTP    *http.Client
}

func New(baseURL string) *Client {
	// Whisper on CPU can take a few minutes for a 45-minute session.
	return &Client{BaseURL: baseURL, HTTP: &http.Client{Timeout: 15 * time.Minute}}
}

// Analyze transcribes the learner's chunks. Words inside `exclude` (tutor speech picked up by the
// mic) are dropped before metrics.
func (c *Client) Analyze(ctx context.Context, language string, segments []Segment, exclude []Range) (*Result, error) {
	if exclude == nil {
		exclude = []Range{}
	}
	body, _ := json.Marshal(map[string]any{"language": language, "segments": segments, "exclude": exclude})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/v1/analyze", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, fmt.Errorf("audio service: %w", err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("audio service %d: %s", resp.StatusCode, string(data))
	}
	var r Result
	if err := json.Unmarshal(data, &r); err != nil {
		return nil, fmt.Errorf("audio service response: %w", err)
	}
	return &r, nil
}

// MeetingLine is one line of an uploaded meeting and the voice it was given.
type MeetingLine struct {
	StartMs int64  `json:"start_ms"`
	EndMs   int64  `json:"end_ms"`
	Text    string `json:"text"`
	Speaker int    `json:"speaker"`
	Words   []Word `json:"words"`
}

type MeetingSpeaker struct {
	ID            int      `json:"id"`
	TalkMs        int64    `json:"talk_ms"`
	Lines         int      `json:"lines"`
	SampleStartMs int64    `json:"sample_start_ms"`
	SampleEndMs   int64    `json:"sample_end_ms"`
	SampleText    string   `json:"sample_text"`
	Distance      *float64 `json:"distance"`
}

type MeetingResult struct {
	DurationMs  int64            `json:"duration_ms"`
	Transcriber string           `json:"transcriber"`
	Lines       []MeetingLine    `json:"lines"`
	Speakers    []MeetingSpeaker `json:"speakers"`
	Guess       *int             `json:"guess"`
	Confident   bool             `json:"confident"`
}

// StatusError is a non-200 answer from the audio service. 4xx means the input itself is bad
// (unreadable file, too long): retrying won't help.
type StatusError struct {
	Status int
	Body   string
}

func (e *StatusError) Error() string { return fmt.Sprintf("audio service %d: %s", e.Status, e.Body) }

func (c *Client) post(ctx context.Context, path string, in, out any) error {
	body, _ := json.Marshal(in)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("audio service: %w", err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		return &StatusError{Status: resp.StatusCode, Body: string(data)}
	}
	if err := json.Unmarshal(data, out); err != nil {
		return fmt.Errorf("audio service response: %w", err)
	}
	return nil
}

// Meeting transcribes an uploaded meeting and splits it into voices. practice (with exclude:
// the tutor's ranges) is the learner's own voice, to guess which one is theirs.
func (c *Client) Meeting(ctx context.Context, language, file string, practice []Segment, exclude []Range) (*MeetingResult, error) {
	if practice == nil {
		practice = []Segment{}
	}
	if exclude == nil {
		exclude = []Range{}
	}
	var r MeetingResult
	err := c.post(ctx, "/v1/meeting", map[string]any{"language": language, "file": file, "practice": practice, "practice_exclude": exclude}, &r)
	if err != nil {
		return nil, err
	}
	return &r, nil
}

// Metrics computes delivery metrics for words already transcribed.
func (c *Client) Metrics(ctx context.Context, language string, words []Word) (*Delivery, error) {
	if words == nil {
		words = []Word{}
	}
	var d Delivery
	if err := c.post(ctx, "/v1/metrics", map[string]any{"language": language, "words": words}, &d); err != nil {
		return nil, err
	}
	if d.Fillers == nil {
		d.Fillers = map[string]int{}
	}
	return &d, nil
}
