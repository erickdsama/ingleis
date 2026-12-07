package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/riverqueue/river"

	"github.com/erickdsama/ingleis/worker/internal/audio"
)

// How many of the learner's latest practice sessions lend their voice to guess which voice of a
// meeting is theirs (the audio service uses a few minutes of it).
const practiceSessionsForVoice = 3

// Each practice session gets its own stretch of a shared timeline, so their tutor ranges don't
// overlap (sessions are capped far below this).
const practiceTimelineStride = int64(100_000_000)

// Between the learner's lines when someone else spoke in between: longer than any "long pause",
// so the time others talked is not counted as the learner hesitating.
const otherSpeakerGapMs = 13_000

var errNoSpeech = errors.New("no speech found in the recording")

// TranscribeMeetingWorker transcribes an uploaded meeting and splits it into voices; the learner
// then picks theirs in the app (session status choose_speaker).
type TranscribeMeetingWorker struct {
	river.WorkerDefaults[TranscribeMeetingArgs]
	Pool  *pgxpool.Pool
	Audio *audio.Client
}

// Whisper over an hour-long meeting on a CPU can take a long while.
func (w *TranscribeMeetingWorker) Timeout(*river.Job[TranscribeMeetingArgs]) time.Duration {
	return 3 * time.Hour
}

func (w *TranscribeMeetingWorker) Work(ctx context.Context, job *river.Job[TranscribeMeetingArgs]) error {
	err := w.transcribe(ctx, job.Args.SessionID)
	var se *audio.StatusError
	permanent := (errors.As(err, &se) && se.Status >= 400 && se.Status < 500) || errors.Is(err, errNoSpeech)
	if err != nil && (permanent || job.Attempt >= job.MaxAttempts) {
		code := "transcription_failed"
		if errors.Is(err, errNoSpeech) {
			code = "no_speech"
		} else if permanent && strings.Contains(se.Body, "too_long") {
			code = "too_long"
		} else if permanent && strings.Contains(se.Body, "decode_failed") {
			code = "unreadable"
		}
		if ferr := w.markFailed(ctx, job.Args.SessionID, code, err); ferr != nil {
			return errors.Join(err, ferr)
		}
		if permanent {
			return river.JobCancel(err)
		}
	}
	return err
}

func (w *TranscribeMeetingWorker) transcribe(ctx context.Context, sessionID string) error {
	var userID, status string
	var key *string
	err := w.Pool.QueryRow(ctx, `
		SELECT s.user_id::text, s.status, m.file_key FROM practice_sessions s JOIN meetings m ON m.session_id = s.id
		WHERE s.id = $1`, sessionID).Scan(&userID, &status, &key)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil // deleted meanwhile
	}
	if err != nil {
		return err
	}
	if status != "transcribing" || key == nil {
		return nil // stale job
	}
	practice, exclude, err := w.practiceVoice(ctx, userID)
	if err != nil {
		return err
	}
	res, err := w.Audio.Meeting(ctx, "en", *key, practice, exclude)
	if err != nil {
		return err
	}
	if len(res.Lines) == 0 {
		return errNoSpeech
	}
	lines, _ := json.Marshal(res.Lines)
	speakers, _ := json.Marshal(res.Speakers)
	return pgx.BeginFunc(ctx, w.Pool, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `SELECT status FROM practice_sessions WHERE id = $1 FOR UPDATE`, sessionID).Scan(&status); err != nil {
			return err
		}
		if status != "transcribing" {
			return nil
		}
		if _, err := tx.Exec(ctx, `
			UPDATE meetings SET duration_ms = $2, transcriber = $3, lines = $4, speakers = $5, guess = $6, confident = $7, error = NULL
			WHERE session_id = $1`, sessionID, res.DurationMs, res.Transcriber, lines, speakers, res.Guess, res.Confident); err != nil {
			return err
		}
		mins := float64(res.DurationMs) / 60_000
		if err := usage(ctx, tx, userID, sessionID, "whisper-"+res.Transcriber, "transcription_minutes", float64(int64(mins*1000))/1000); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE practice_sessions SET status = 'choose_speaker' WHERE id = $1`, sessionID); err != nil {
			return err
		}
		return stateEvent(ctx, tx, sessionID, 0, "transcribing", "choose_speaker", "")
	})
}

// practiceVoice returns the learner's latest practice recordings (and the tutor's ranges in them)
// on one timeline, each session in its own stretch.
func (w *TranscribeMeetingWorker) practiceVoice(ctx context.Context, userID string) ([]audio.Segment, []audio.Range, error) {
	rows, err := w.Pool.Query(ctx, `
		SELECT s.id::text FROM practice_sessions s
		WHERE s.user_id = $1 AND s.mode <> 'meeting' AND s.status IN ('evaluated', 'finished', 'evaluating', 'failed')
		  AND EXISTS (SELECT 1 FROM audio_chunks c WHERE c.session_id = s.id)
		ORDER BY s.created_at DESC LIMIT $2`, userID, practiceSessionsForVoice)
	if err != nil {
		return nil, nil, err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, nil, err
	}
	ev := &EvaluateWorker{Pool: w.Pool}
	var segs []audio.Segment
	var excl []audio.Range
	for i, id := range ids {
		base := int64(i) * practiceTimelineStride
		ss, err := ev.loadSegments(ctx, id)
		if err != nil {
			return nil, nil, err
		}
		_, ranges, err := ev.loadTutor(ctx, id)
		if err != nil {
			return nil, nil, err
		}
		for _, sg := range ss {
			sg.StartMs += base
			segs = append(segs, sg)
		}
		for _, r := range ranges {
			excl = append(excl, audio.Range{StartMs: r.StartMs + base, EndMs: r.EndMs + base})
		}
	}
	return segs, excl, nil
}

func (w *TranscribeMeetingWorker) markFailed(ctx context.Context, sessionID, code string, cause error) error {
	return pgx.BeginFunc(ctx, w.Pool, func(tx pgx.Tx) error {
		var status string
		err := tx.QueryRow(ctx, `SELECT status FROM practice_sessions WHERE id = $1 FOR UPDATE`, sessionID).Scan(&status)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && status != "transcribing") {
			return nil
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE meetings SET error = $2 WHERE session_id = $1`, sessionID, clip(code+": "+cause.Error(), 2000)); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE practice_sessions SET status = 'failed' WHERE id = $1`, sessionID); err != nil {
			return err
		}
		return stateEvent(ctx, tx, sessionID, 0, "transcribing", "failed", code)
	})
}

// meetingLine is a line kept after the learner picked their voice (see api/app/routers/meetings.py).
type meetingLine struct {
	Who     string       `json:"who"` // learner | other
	StartMs int64        `json:"start_ms"`
	EndMs   int64        `json:"end_ms"`
	Text    string       `json:"text"`
	Words   []audio.Word `json:"words"`
}

// meetingInput: the learner's lines of an uploaded meeting (already transcribed), with the short
// context lines kept before them.
func (w *EvaluateWorker) meetingInput(ctx context.Context, s *sessionCtx) (*evalInput, error) {
	var raw []byte
	var duration int64
	var transcriber *string
	err := w.Pool.QueryRow(ctx, `SELECT lines, duration_ms, transcriber FROM meetings WHERE session_id = $1`, s.ID).Scan(&raw, &duration, &transcriber)
	if err != nil {
		return nil, fmt.Errorf("meeting: %w", err)
	}
	var lines []meetingLine
	if err := json.Unmarshal(raw, &lines); err != nil {
		return nil, fmt.Errorf("meeting lines: %w", err)
	}
	turns, words, compact := MeetingTurns(lines)
	d, err := w.Audio.Metrics(ctx, "en", compact)
	if err != nil {
		return nil, err
	}
	// Pauses were measured on the compacted timeline: put them back on the meeting's.
	for i, p := range d.LongPauses {
		d.LongPauses[i].StartMs = uncompact(words, compact, p.StartMs)
	}
	if d.LongPauses == nil {
		d.LongPauses = []audio.Pause{}
	}
	name := "whisper"
	if transcriber != nil {
		name = *transcriber
	}
	return &evalInput{
		tr:            Transcript{DurationMs: duration, Turns: turns, Words: words},
		delivery:      *d,
		transcriber:   name,
		system:        meetingSystemPrompt,
		promptVersion: MeetingPromptVersion,
	}, nil
}

// MeetingTurns turns the kept lines into transcript turns: the learner's consecutive lines (nobody
// else in between) become one turn, context lines become "tutor" turns (shown as OTHER).
// It also returns the learner's words, and the same words on a compacted timeline for the
// delivery metrics: a real pause between two of the learner's lines stays, but where someone else
// talked in between the gap is set past the long-pause range, so listening is not hesitating.
func MeetingTurns(lines []meetingLine) (turns []Turn, words []audio.Word, compact []audio.Word) {
	var shift, lastEnd int64
	prevLearner := false
	for _, ln := range lines {
		if ln.Who != "learner" {
			turns = append(turns, Turn{Speaker: "tutor", TMs: ln.StartMs, EndMs: ln.EndMs, Text: ln.Text})
			prevLearner = false
			continue
		}
		if len(compact) > 0 && !prevLearner {
			// Someone else spoke: place this line otherSpeakerGapMs after the learner's last word.
			shift = lastEnd + otherSpeakerGapMs - ln.StartMs
		}
		for _, wd := range ln.Words {
			words = append(words, wd)
			c := wd
			c.StartMs += shift
			c.EndMs += shift
			compact = append(compact, c)
			lastEnd = c.EndMs
		}
		if n := len(turns); prevLearner && n > 0 && turns[n-1].Speaker == "learner" {
			turns[n-1].Text += " " + ln.Text
			turns[n-1].EndMs = ln.EndMs
		} else {
			turns = append(turns, Turn{Speaker: "learner", TMs: ln.StartMs, EndMs: ln.EndMs, Text: ln.Text})
		}
		prevLearner = true
	}
	return turns, words, compact
}

// uncompact maps a compacted time back to the meeting: same offset as the last word before it.
func uncompact(words, compact []audio.Word, t int64) int64 {
	for i := len(compact) - 1; i >= 0; i-- {
		if compact[i].StartMs <= t {
			return t + words[i].StartMs - compact[i].StartMs
		}
	}
	return t
}
