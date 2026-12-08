package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/riverqueue/river"

	"github.com/erickdsama/ingleis/worker/internal/audio"
	"github.com/erickdsama/ingleis/worker/internal/llm"
)

// Below this much learner speech there is not enough to judge fairly: metrics only.
const minSpeakingMs = 45_000

// Learner words separated by more than this start a new line.
const turnGapMs = 1_500

// How many corrections become review cards ("your 3 most useful fixes").
const reviewCards = 3

var levels = []string{"A1", "A2", "B1", "B2", "C1", "C2"}

// CEFR-J sub-levels: the study plan's cycle goal is the next one (app/study_plan.py).
var sublevels = []string{"A1.1", "A1.2", "A1.3", "A2.1", "A2.2", "B1.1", "B1.2", "B2.1", "B2.2", "C1", "C2"}
var categories = []string{"grammar", "vocabulary", "structure", "naturalness"}

type EvaluateWorker struct {
	river.WorkerDefaults[EvaluateSessionArgs]
	Pool  *pgxpool.Pool
	Audio *audio.Client
	LLM   llm.Client
	// Clients picks the client per learner (own key). Nil: always LLM.
	Clients llm.Factory
	// Model name recorded with the evaluation (the client may serve a fallback; usage has the real one).
	Model string
	// CheapModel is used for jobs flagged cheap (monthly budget reached). Empty: always Model.
	CheapModel string
}

// River's default job timeout is 1 minute; Whisper on a long session plus one Claude call takes
// several, so the job was cancelled mid-request ("context deadline exceeded") and never finished.
func (w *EvaluateWorker) Timeout(*river.Job[EvaluateSessionArgs]) time.Duration {
	return 15 * time.Minute
}

type sessionCtx struct {
	ID, UserID, Status, Mode string
	Plan                     map[string]any
	PlannedMinutes           int
	ActiveMs                 int64
	Role, Goal, GoalDetail   *string
	Comfort, Level           *string
	// Interface language (es | en): the explanations are written in it.
	UILanguage *string
}

type Turn struct {
	Speaker string `json:"speaker"` // tutor | learner
	TMs     int64  `json:"t_ms"`
	EndMs   int64  `json:"end_ms,omitempty"`
	Text    string `json:"text"`
}

type Transcript struct {
	DurationMs int64        `json:"duration_ms"`
	Turns      []Turn       `json:"turns"`
	Words      []audio.Word `json:"words"`
	Waveform   []int        `json:"waveform"`
	EchoWords  int          `json:"echo_words"`
}

type Correction struct {
	TMs      int64  `json:"t_ms"`
	Said     string `json:"said"`
	Better   string `json:"better"`
	Category string `json:"category"`
	Skill    string `json:"skill"`
	WhyES    string `json:"why_es"`
	Severity int    `json:"severity"`
}

type SkillScore struct {
	Key        string `json:"key"`
	Score      int    `json:"score"`
	EvidenceES string `json:"evidence_es"`
}

type Content struct {
	SummaryES     string `json:"summary_es"`
	LevelEstimate string `json:"level_estimate"`
	LevelCEFRJ    string `json:"level_cefrj"`
	Strength      struct {
		TMs    int64  `json:"t_ms"`
		Quote  string `json:"quote"`
		NoteES string `json:"note_es"`
	} `json:"strength"`
	Corrections []Correction `json:"corrections"`
	Skills      []SkillScore `json:"skills"`
	NextStepsES []string     `json:"next_steps_es"`
	CAF         struct {
		ASUnits        int `json:"as_units"`
		ErrorFreeUnits int `json:"error_free_units"`
		Clauses        int `json:"clauses"`
	} `json:"caf"`
}

func (w *EvaluateWorker) Work(ctx context.Context, job *river.Job[EvaluateSessionArgs]) error {
	model := w.Model
	if job.Args.Cheap && w.CheapModel != "" {
		model = w.CheapModel
	}
	err := w.evaluate(ctx, job.Args.SessionID, job.Attempt, model)
	if errors.Is(err, llm.ErrNoKey) {
		// Retrying won't help: fail now so the summary asks for a key ("Analizar otra vez" after).
		if ferr := w.markFailed(ctx, job.Args.SessionID, err); ferr != nil {
			return errors.Join(err, ferr)
		}
		return river.JobCancel(err)
	}
	if err != nil && job.Attempt >= job.MaxAttempts {
		// Last attempt: show the failure (the learner can retry; the audio is kept).
		if ferr := w.markFailed(ctx, job.Args.SessionID, err); ferr != nil {
			return errors.Join(err, ferr)
		}
	}
	return err
}

func (w *EvaluateWorker) evaluate(ctx context.Context, sessionID string, attempt int, model string) error {
	s, err := w.loadSession(ctx, sessionID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil // deleted meanwhile
	}
	if err != nil {
		return err
	}
	if s.Status != "evaluating" {
		return nil // stale job
	}
	if _, err := w.Pool.Exec(ctx, `UPDATE evaluations SET attempts = $2, updated_at = now() WHERE session_id = $1`, sessionID, attempt); err != nil {
		return err
	}

	var in *evalInput
	if s.Mode == "meeting" {
		in, err = w.meetingInput(ctx, s)
	} else {
		in, err = w.practiceInput(ctx, s)
	}
	if err != nil {
		return err
	}
	tr, d := in.tr, in.delivery
	if d.SpeakingMs < minSpeakingMs {
		return w.save(ctx, s, saveArgs{tr: tr, delivery: d, insufficient: true, transcriber: in.transcriber, transcriptionMs: in.transcriptionMs, promptVersion: in.promptVersion})
	}

	skillKeys, err := w.loadSkillKeys(ctx)
	if err != nil {
		return err
	}
	client := w.LLM
	if w.Clients != nil {
		if client, err = w.Clients(ctx, s.UserID); err != nil {
			return err
		}
	}
	turnTimes, quotes := learnerTurns(tr.Turns)
	cctx := llm.WithHints(ctx, llm.Hints{TurnTimes: turnTimes, Quotes: quotes})
	resp, err := client.Complete(cctx, llm.Request{
		System: in.system,
		User:   BuildUserPrompt(s, tr.Turns, d, skillKeys),
		Schema: ContentSchema(skillKeys),
		Model:  model,
	})
	if resp != nil {
		// Tokens are spent even when the reply is unusable; record them either way.
		if uerr := w.recordLLMUsage(ctx, s, resp.Usage); uerr != nil {
			return errors.Join(err, uerr)
		}
	}
	if err != nil {
		return err
	}
	var c Content
	if err := json.Unmarshal(resp.JSON, &c); err != nil {
		return fmt.Errorf("evaluation JSON: %w", err)
	}
	if err := Sanitize(&c, tr.Turns, skillKeys); err != nil {
		return err
	}
	if client.Name() == "local" {
		// Free mode: a second, narrow check per correction drops the ones a small model invents.
		var vu llm.Usage
		c.Corrections, vu = VerifyCorrections(ctx, client, c.Corrections)
		if vu.InputTokens > 0 {
			if err := w.recordLLMUsage(ctx, s, vu); err != nil {
				return err
			}
		}
	}
	return w.save(ctx, s, saveArgs{tr: tr, delivery: d, content: &c, transcriber: in.transcriber, transcriptionMs: in.transcriptionMs, model: resp.Usage.Model, promptVersion: in.promptVersion})
}

// evalInput is what the evaluator needs, from a practice session or from an uploaded meeting.
type evalInput struct {
	tr              Transcript
	delivery        audio.Delivery
	transcriber     string
	transcriptionMs int64
	system          string
	promptVersion   string
}

// practiceInput transcribes the learner's microphone and interleaves the tutor's lines.
func (w *EvaluateWorker) practiceInput(ctx context.Context, s *sessionCtx) (*evalInput, error) {
	segments, err := w.loadSegments(ctx, s.ID)
	if err != nil {
		return nil, err
	}
	tutorTurns, tutorRanges, err := w.loadTutor(ctx, s.ID)
	if err != nil {
		return nil, err
	}
	res := &audio.Result{Transcriber: "none", Metrics: audio.Delivery{Fillers: map[string]int{}}}
	if len(segments) > 0 {
		if res, err = w.Audio.Analyze(ctx, "en", segments, tutorRanges); err != nil {
			return nil, err
		}
	}
	return &evalInput{
		tr: Transcript{
			DurationMs: res.DurationMs,
			Turns:      MergeTurns(tutorTurns, res.Words),
			Words:      res.Words,
			Waveform:   res.Waveform,
			EchoWords:  res.EchoWords,
		},
		delivery:        res.Metrics,
		transcriber:     res.Transcriber,
		transcriptionMs: res.DurationMs,
		system:          systemPrompt,
		promptVersion:   PromptVersion,
	}, nil
}

func (w *EvaluateWorker) loadSession(ctx context.Context, id string) (*sessionCtx, error) {
	var s sessionCtx
	var plan []byte
	err := w.Pool.QueryRow(ctx, `
		SELECT s.id::text, s.user_id::text, s.status, s.mode, s.plan, s.planned_minutes, s.active_ms,
		       p.role,
		       -- All their goals in one line; "other" is their own words.
		       (SELECT string_agg(CASE WHEN g = 'other' THEN COALESCE(p.goal_detail, g) ELSE g END, ', ')
		        FROM jsonb_array_elements_text(p.goals) g),
		       p.goal_detail,
		       (SELECT string_agg(c, ', ') FROM jsonb_array_elements_text(p.comforts) c),
		       p.level_declared, p.ui_language
		FROM practice_sessions s
		LEFT JOIN profiles p ON p.user_id = s.user_id
		WHERE s.id = $1`, id).Scan(
		&s.ID, &s.UserID, &s.Status, &s.Mode, &plan, &s.PlannedMinutes, &s.ActiveMs,
		&s.Role, &s.Goal, &s.GoalDetail, &s.Comfort, &s.Level, &s.UILanguage)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(plan, &s.Plan)
	return &s, nil
}

// storageKey turns the API's stored chunk path into a key relative to the shared audio folder
// (<user>/<session>/<file>), whatever the API's AUDIO_DIR was.
func storageKey(path string) string {
	parts := strings.Split(filepath.ToSlash(path), "/")
	if len(parts) < 3 {
		return path
	}
	return strings.Join(parts[len(parts)-3:], "/")
}

func (w *EvaluateWorker) loadSegments(ctx context.Context, sessionID string) ([]audio.Segment, error) {
	rows, err := w.Pool.Query(ctx, `
		SELECT segment, segment_start_ms, path FROM audio_chunks
		WHERE session_id = $1 ORDER BY segment, seq`, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []audio.Segment
	last := -1
	for rows.Next() {
		var seg int
		var start int64
		var path string
		if err := rows.Scan(&seg, &start, &path); err != nil {
			return nil, err
		}
		if seg != last {
			out = append(out, audio.Segment{StartMs: start})
			last = seg
		}
		out[len(out)-1].Files = append(out[len(out)-1].Files, storageKey(path))
	}
	return out, rows.Err()
}

// loadTutor returns the partner's lines (context for the model) and the ranges when the partner
// was audible (to drop words the learner's mic picked up from the speaker).
func (w *EvaluateWorker) loadTutor(ctx context.Context, sessionID string) ([]Turn, []audio.Range, error) {
	rows, err := w.Pool.Query(ctx, `
		SELECT type, t_ms, payload FROM session_events
		WHERE session_id = $1 AND type IN ('tutor_turn', 'tutor_speech_started', 'tutor_speech_stopped', 'state')
		ORDER BY id`, sessionID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var turns []Turn
	var ranges []audio.Range
	open := int64(-1)
	for rows.Next() {
		var typ string
		var t int64
		var raw []byte
		if err := rows.Scan(&typ, &t, &raw); err != nil {
			return nil, nil, err
		}
		var p map[string]any
		_ = json.Unmarshal(raw, &p)
		switch typ {
		case "tutor_turn":
			text, _ := p["text"].(string)
			if text = strings.TrimSpace(text); text == "" {
				continue
			}
			start := t
			if v, ok := p["start_ms"].(float64); ok && v >= 0 && int64(v) <= t {
				start = int64(v)
			}
			turns = append(turns, Turn{Speaker: "tutor", TMs: start, Text: text})
		case "tutor_speech_started":
			if open < 0 {
				open = t
			}
		case "tutor_speech_stopped", "state":
			// A pause or disconnect also ends whatever the tutor was saying.
			if open >= 0 && t >= open {
				ranges = append(ranges, audio.Range{StartMs: open, EndMs: t + 300})
			}
			open = -1
		}
	}
	sort.SliceStable(turns, func(i, j int) bool { return turns[i].TMs < turns[j].TMs })
	return turns, ranges, rows.Err()
}

func (w *EvaluateWorker) loadSkillKeys(ctx context.Context) ([]string, error) {
	rows, err := w.Pool.Query(ctx, `SELECT key FROM skills ORDER BY position`)
	if err != nil {
		return nil, err
	}
	keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err == nil && len(keys) == 0 {
		err = errors.New("skills table is empty (the API seeds it at startup)")
	}
	return keys, err
}

// MergeTurns groups learner words into lines and interleaves them with the tutor's lines.
// A learner line also breaks when a tutor line starts between two words.
func MergeTurns(tutor []Turn, words []audio.Word) []Turn {
	breaks := make([]int64, 0, len(tutor))
	for _, t := range tutor {
		breaks = append(breaks, t.TMs)
	}
	var learner []Turn
	bi := 0
	for _, wd := range words {
		crossed := false
		for bi < len(breaks) && breaks[bi] <= wd.StartMs {
			bi++
			crossed = true
		}
		n := len(learner)
		text := strings.TrimSpace(wd.Text)
		if n == 0 || crossed || wd.StartMs-learner[n-1].EndMs > turnGapMs {
			learner = append(learner, Turn{Speaker: "learner", TMs: wd.StartMs, EndMs: wd.EndMs, Text: text})
			continue
		}
		learner[n-1].Text += " " + text
		learner[n-1].EndMs = wd.EndMs
	}
	all := append(append([]Turn{}, tutor...), learner...)
	sort.SliceStable(all, func(i, j int) bool { return all[i].TMs < all[j].TMs })
	return all
}

func learnerTurns(turns []Turn) ([]int64, []string) {
	var ts []int64
	var qs []string
	for _, t := range turns {
		if t.Speaker == "learner" {
			ts = append(ts, t.TMs)
			q := t.Text
			if words := strings.Fields(q); len(words) > 14 {
				q = strings.Join(words[:14], " ")
			}
			qs = append(qs, q)
		}
	}
	return ts, qs
}

func deref(p *string, fallback string) string {
	if p == nil || strings.TrimSpace(*p) == "" {
		return fallback
	}
	return *p
}

func clip(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

func BuildUserPrompt(s *sessionCtx, turns []Turn, d audio.Delivery, skills []string) string {
	var b strings.Builder
	goal := deref(s.Goal, "speak English with confidence")
	if goal == "other" {
		goal = deref(s.GoalDetail, "speak English with confidence")
	}
	feedback := "Spanish"
	if deref(s.UILanguage, "es") == "en" {
		feedback = "English"
	}
	fmt.Fprintf(&b, "<learner job=%q goal=%q comfort=%q self_reported_level=%q feedback_language=%q/>\n",
		deref(s.Role, "professional"), goal, deref(s.Comfort, "unknown"), deref(s.Level, "unknown"), feedback)
	plan, _ := json.Marshal(s.Plan)
	fmt.Fprintf(&b, "<session mode=%q planned_minutes=\"%d\" active_minutes=\"%.1f\">%s</session>\n", s.Mode, s.PlannedMinutes, float64(s.ActiveMs)/60000, clip(string(plan), 2000))
	fmt.Fprintf(&b, "<skill_keys>%s</skill_keys>\n", strings.Join(skills, ", "))
	b.WriteString("<transcript>\n")
	for _, t := range turns {
		who := "PARTNER"
		if s.Mode == "meeting" {
			who = "OTHER"
		}
		if t.Speaker == "learner" {
			who = "LEARNER"
		}
		fmt.Fprintf(&b, "[t_ms=%d] %s: %s\n", t.TMs, who, t.Text)
	}
	b.WriteString("</transcript>\n")
	metrics, _ := json.Marshal(d)
	fmt.Fprintf(&b, "<delivery_metrics>%s</delivery_metrics>\n", metrics)
	b.WriteString("Use only t_ms values that start a LEARNER line in the transcript.")
	return b.String()
}

// ContentSchema is the structured-output schema. Structured outputs reject numeric bounds, so
// ranges are stated in descriptions and enforced in Sanitize.
func ContentSchema(skills []string) map[string]any {
	str := map[string]any{"type": "string"}
	integer := func(desc string) map[string]any { return map[string]any{"type": "integer", "description": desc} }
	obj := func(props map[string]any) map[string]any {
		req := make([]string, 0, len(props))
		for k := range props {
			req = append(req, k)
		}
		sort.Strings(req)
		return map[string]any{"type": "object", "properties": props, "required": req, "additionalProperties": false}
	}
	skillEnum := map[string]any{"type": "string", "enum": skills}
	return obj(map[string]any{
		"summary_es":     str,
		"level_estimate": map[string]any{"type": "string", "enum": levels},
		"level_cefrj":    map[string]any{"type": "string", "enum": sublevels},
		"strength":       obj(map[string]any{"t_ms": integer("t_ms of a LEARNER line"), "quote": str, "note_es": str}),
		"corrections": map[string]any{"type": "array", "description": "3 to 6, most useful first", "items": obj(map[string]any{
			"t_ms":     integer("t_ms of the LEARNER line quoted"),
			"said":     str,
			"better":   str,
			"category": map[string]any{"type": "string", "enum": categories},
			"skill":    skillEnum,
			"why_es":   str,
			"severity": integer("1 minor, 2 noticeable, 3 blocks meaning or very frequent"),
		})},
		"skills":        map[string]any{"type": "array", "items": obj(map[string]any{"key": skillEnum, "score": integer("1 to 5"), "evidence_es": str})},
		"next_steps_es": map[string]any{"type": "array", "items": str},
		"caf":           obj(map[string]any{"as_units": integer("AS-units"), "error_free_units": integer("AS-units without errors"), "clauses": integer("clauses")}),
	})
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func clampInt(v, lo, hi int) int {
	return int(math.Max(float64(lo), math.Min(float64(hi), float64(v))))
}

// Sanitize keeps the model's output inside what the app can show and store: timestamps snap to
// the learner line they quote, unknown keys and empty corrections are dropped, numbers are
// clamped.
func Sanitize(c *Content, turns []Turn, skills []string) error {
	if !contains(levels, c.LevelEstimate) {
		return fmt.Errorf("invalid level %q", c.LevelEstimate)
	}
	// A sub-level outside the main level (or missing) falls back to the main level's first one.
	if !contains(sublevels, c.LevelCEFRJ) || c.LevelCEFRJ[:2] != c.LevelEstimate {
		c.LevelCEFRJ = c.LevelEstimate
		for _, s := range sublevels {
			if strings.HasPrefix(s, c.LevelEstimate) {
				c.LevelCEFRJ = s
				break
			}
		}
	}
	var starts []int64
	for _, t := range turns {
		if t.Speaker == "learner" {
			starts = append(starts, t.TMs)
		}
	}
	snap := func(t int64) int64 {
		if len(starts) == 0 {
			return 0
		}
		best := starts[0]
		for _, s := range starts {
			if s <= t {
				best = s
			}
		}
		return best
	}
	c.Strength.TMs = snap(c.Strength.TMs)
	haveText := false
	for _, t := range turns {
		haveText = haveText || (t.Speaker == "learner" && strings.TrimSpace(t.Text) != "")
	}
	var keep []Correction
	for _, x := range c.Corrections {
		x.Said, x.Better = strings.TrimSpace(x.Said), strings.TrimSpace(x.Better)
		if x.Said == "" || x.Better == "" || strings.EqualFold(x.Said, x.Better) || cosmetic(x.Said, x.Better) {
			continue
		}
		// Must quote something the learner said; moved to that line (when we have their words).
		if haveText {
			t, ok := anchorQuote(x.Said, x.TMs, turns)
			if !ok {
				continue
			}
			x.TMs = t
		}
		if !contains(skills, x.Skill) {
			x.Skill = ""
		}
		if !contains(categories, x.Category) {
			x.Category = "grammar"
		}
		x.TMs = snap(x.TMs)
		x.Severity = clampInt(x.Severity, 1, 3)
		keep = append(keep, x)
		if len(keep) == 6 {
			break
		}
	}
	c.Corrections = keep
	seen := map[string]bool{}
	var sk []SkillScore
	for _, x := range c.Skills {
		if !contains(skills, x.Key) || seen[x.Key] {
			continue
		}
		seen[x.Key] = true
		x.Score = clampInt(x.Score, 1, 5)
		sk = append(sk, x)
	}
	c.Skills = sk
	if len(c.NextStepsES) > 3 {
		c.NextStepsES = c.NextStepsES[:3]
	}
	c.CAF.ASUnits = max(c.CAF.ASUnits, 0)
	c.CAF.ErrorFreeUnits = clampInt(c.CAF.ErrorFreeUnits, 0, c.CAF.ASUnits)
	c.CAF.Clauses = max(c.CAF.Clauses, 0)
	return nil
}

// CAF turns the model's AS-unit counts and the measured words into the three numbers tracked
// over time: accuracy (error-free units), complexity (clauses per unit, words per unit), fluency
// (from the audio).
func CAF(c *Content, d audio.Delivery) map[string]any {
	out := map[string]any{"wpm": d.WPM, "filler_per_min": d.FillerPerMin, "long_pauses": len(d.LongPauses)}
	if c == nil || c.CAF.ASUnits == 0 {
		return out
	}
	u := float64(c.CAF.ASUnits)
	round := func(v float64) float64 { return math.Round(v*100) / 100 }
	out["as_units"] = c.CAF.ASUnits
	out["accuracy"] = round(float64(c.CAF.ErrorFreeUnits) / u)
	out["clauses_per_unit"] = round(float64(c.CAF.Clauses) / u)
	out["words_per_unit"] = round(float64(d.Words) / u)
	return out
}

// fluencyScores maps delivery metrics to the two fluency skills (0-100).
func fluencyScores(d audio.Delivery) map[string]float64 {
	minutes := float64(d.SpeakingMs) / 60000
	pausesPerMin := 0.0
	if minutes > 0 {
		pausesPerMin = float64(len(d.LongPauses)) / minutes
	}
	return map[string]float64{
		"fillers": math.Max(0, math.Min(100, 100-d.FillerPerMin*12.5)),
		"pauses":  math.Max(0, math.Min(100, 100-pausesPerMin*25)),
	}
}

type saveArgs struct {
	tr              Transcript
	delivery        audio.Delivery
	content         *Content
	insufficient    bool
	transcriber     string
	transcriptionMs int64
	model           string
	promptVersion   string
}

func (w *EvaluateWorker) save(ctx context.Context, s *sessionCtx, a saveArgs) error {
	tr, _ := json.Marshal(a.tr)
	dl, _ := json.Marshal(a.delivery)
	caf, _ := json.Marshal(CAF(a.content, a.delivery))
	var content []byte
	if a.content != nil {
		content, _ = json.Marshal(a.content)
	}
	model := a.model
	if model == "" && a.content != nil {
		model = w.Model
	}
	return pgx.BeginFunc(ctx, w.Pool, func(tx pgx.Tx) error {
		var status string
		var active int64
		if err := tx.QueryRow(ctx, `SELECT status, active_ms FROM practice_sessions WHERE id = $1 FOR UPDATE`, s.ID).Scan(&status, &active); err != nil {
			return err
		}
		if status != "evaluating" {
			return nil
		}
		if _, err := tx.Exec(ctx, `
			UPDATE evaluations SET status = 'done', error = NULL, prompt_version = $2, model = NULLIF($3, ''), transcriber = $4,
			       transcript = $5, delivery = $6, caf = $7, content = $8, insufficient = $9, updated_at = now()
			WHERE session_id = $1`,
			s.ID, a.promptVersion, model, a.transcriber, tr, dl, caf, content, a.insufficient); err != nil {
			return err
		}
		// Re-evaluating replaces this session's cards that were never reviewed.
		if _, err := tx.Exec(ctx, `DELETE FROM review_items WHERE session_id = $1 AND reps = 0 AND status = 'active'`, s.ID); err != nil {
			return err
		}
		if a.content != nil {
			for i, c := range a.content.Corrections {
				if i >= reviewCards {
					break
				}
				if _, err := tx.Exec(ctx, `
					INSERT INTO review_items (id, user_id, session_id, skill_key, category, said, better, why, t_ms, severity, status, step, reps, lapses, due_at, created_at)
					VALUES (gen_random_uuid(), $1, $2, NULLIF($3, ''), $4, $5, $6, $7, $8, $9, 'active', 0, 0, 0, now(), now())`,
					s.UserID, s.ID, c.Skill, c.Category, c.Said, c.Better, c.WhyES, c.TMs, c.Severity); err != nil {
					return err
				}
			}
			errorsBySkill := map[string]int{}
			for _, c := range a.content.Corrections {
				if c.Skill != "" {
					errorsBySkill[c.Skill]++
				}
			}
			scores := map[string]float64{}
			for _, sk := range a.content.Skills {
				scores[sk.Key] = float64(sk.Score-1) / 4 * 100
			}
			for k := range errorsBySkill {
				if _, ok := scores[k]; !ok {
					scores[k] = 25 // an error with no score given counts as weak
				}
			}
			for k, v := range fluencyScores(a.delivery) {
				scores[k] = v
			}
			for k, v := range scores {
				if err := upsertSkill(ctx, tx, s.UserID, k, v, errorsBySkill[k]); err != nil {
					return err
				}
			}
			// The diagnostic and the weekly check set the level the tutor adapts to (onboarding only guessed it).
			if s.Mode == "diagnostic" || s.Mode == "check" {
				if _, err := tx.Exec(ctx, `UPDATE profiles SET level_declared = $2 WHERE user_id = $1`, s.UserID, a.content.LevelEstimate); err != nil {
					return err
				}
			}
		}
		if a.transcriptionMs > 0 {
			mins := math.Round(float64(a.transcriptionMs)/60_000*1000) / 1000
			if err := usage(ctx, tx, s.UserID, s.ID, "whisper-"+a.transcriber, "transcription_minutes", mins); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE practice_sessions SET status = 'evaluated' WHERE id = $1`, s.ID); err != nil {
			return err
		}
		return stateEvent(ctx, tx, s.ID, active, "evaluating", "evaluated", "")
	})
}

// upsertSkill smooths the score over sessions: 60% history, 40% this session.
func upsertSkill(ctx context.Context, tx pgx.Tx, userID, key string, score float64, errs int) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO skill_scores (user_id, skill_key, score, samples, errors, updated_at)
		VALUES ($1, $2, $3, 1, $4, now())
		ON CONFLICT (user_id, skill_key) DO UPDATE SET
		  score = skill_scores.score * 0.6 + EXCLUDED.score * 0.4,
		  samples = skill_scores.samples + 1,
		  errors = skill_scores.errors + EXCLUDED.errors,
		  updated_at = now()`, userID, key, score, errs)
	return err
}

func stateEvent(ctx context.Context, tx pgx.Tx, sessionID string, tMs int64, from, to, reason string) error {
	payload, _ := json.Marshal(map[string]any{"from": from, "to": to, "reason": reason})
	_, err := tx.Exec(ctx, `INSERT INTO session_events (session_id, type, t_ms, payload, created_at) VALUES ($1, 'state', $2, $3, now())`, sessionID, tMs, payload)
	return err
}

func usage(ctx context.Context, tx pgx.Tx, userID, sessionID, provider, kind string, qty float64) error {
	if qty <= 0 {
		return nil
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO usage_records (user_id, session_id, provider, kind, quantity, created_at)
		VALUES ($1, $2, $3, $4, $5, now())`, userID, sessionID, provider, kind, qty)
	return err
}

func (w *EvaluateWorker) recordLLMUsage(ctx context.Context, s *sessionCtx, u llm.Usage) error {
	return pgx.BeginFunc(ctx, w.Pool, func(tx pgx.Tx) error {
		// For LLM rows the provider column holds the model id: the API prices spend by model.
		name := u.Model
		if name == "" {
			name = u.Provider
		}
		if err := usage(ctx, tx, s.UserID, s.ID, name, "llm_input_tokens", float64(u.InputTokens)); err != nil {
			return err
		}
		return usage(ctx, tx, s.UserID, s.ID, name, "llm_output_tokens", float64(u.OutputTokens))
	})
}

func (w *EvaluateWorker) markFailed(ctx context.Context, sessionID string, cause error) error {
	return pgx.BeginFunc(ctx, w.Pool, func(tx pgx.Tx) error {
		var status string
		var active int64
		err := tx.QueryRow(ctx, `SELECT status, active_ms FROM practice_sessions WHERE id = $1 FOR UPDATE`, sessionID).Scan(&status, &active)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && status != "evaluating") {
			return nil
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE evaluations SET status = 'failed', error = $2, updated_at = now() WHERE session_id = $1`,
			sessionID, clip(cause.Error(), 2000)); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE practice_sessions SET status = 'failed' WHERE id = $1`, sessionID); err != nil {
			return err
		}
		return stateEvent(ctx, tx, sessionID, active, "evaluating", "failed", "evaluation_failed")
	})
}
