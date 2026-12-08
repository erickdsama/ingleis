package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/erickdsama/ingleis/worker/internal/llm"
)

var wordRe = regexp.MustCompile(`[a-z0-9']+`)

func wordsOf(s string) []string { return wordRe.FindAllString(strings.ToLower(s), -1) }

// leadIn words a model sometimes trims off a quote and calls that a "correction".
var leadIn = map[string]bool{"and": true, "but": true, "so": true, "or": true, "then": true, "well": true, "um": true, "uh": true, "eh": true}

func trimLeadIns(w []string) []string {
	for len(w) > 0 && leadIn[w[0]] {
		w = w[1:]
	}
	for len(w) > 0 && leadIn[w[len(w)-1]] {
		w = w[:len(w)-1]
	}
	return w
}

func sameWords(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// cosmetic: better only changes punctuation, case, ellipses or a leading "and/but/so".
func cosmetic(said, better string) bool {
	return sameWords(trimLeadIns(wordsOf(said)), trimLeadIns(wordsOf(better)))
}

// quotedIn is the share of the quote's words found, in order, in the line.
func quotedIn(quote, line string) float64 {
	q, l := wordsOf(quote), wordsOf(line)
	if len(q) == 0 {
		return 0
	}
	i, hit := 0, 0
	for _, w := range q {
		for j := i; j < len(l); j++ {
			if l[j] == w {
				hit++
				i = j + 1
				break
			}
		}
	}
	return float64(hit) / float64(len(q))
}

// anchorQuote moves a correction to the learner line it actually quotes. ok=false when the learner
// never said it (a model paraphrasing, or quoting the partner).
func anchorQuote(said string, tMs int64, turns []Turn) (int64, bool) {
	best, bestT := 0.0, tMs
	for _, t := range turns {
		if t.Speaker != "learner" {
			continue
		}
		score := quotedIn(said, t.Text)
		if score > best || (score == best && t.TMs == tMs) {
			best, bestT = score, t.TMs
		}
	}
	return bestT, best >= 0.8
}

var verifySchema = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"is_mistake": map[string]any{"type": "boolean"},
	},
	"required":             []string{"is_mistake"},
	"additionalProperties": false,
}

const verifySystem = `You check corrections for a Spanish-speaking adult learning to speak English. You get what the learner said out loud and a reviewer's suggested version. Decide whether the learner's version has a real mistake: wrong grammar, wrong tense, a wrong or missing word, wrong word order, or wording a native speaker would find clearly unnatural. These are NOT mistakes: a correct sentence the reviewer just rephrased, a synonym or style preference, casual spoken style, fillers, sentence fragments that are normal in speech, and missing punctuation. Answer in JSON.`

// VerifyCorrections asks the model, one correction at a time, whether the learner's line was
// really wrong. Small local models invent corrections for correct lines; a narrow yes/no question
// catches most of them. On any error the correction is kept (the main pass already judged it).
func VerifyCorrections(ctx context.Context, client llm.Client, cs []Correction) ([]Correction, llm.Usage) {
	var keep []Correction
	var total llm.Usage
	for _, c := range cs {
		user := fmt.Sprintf("Learner said: %q\nSuggested: %q\nIs the learner's version a real mistake?", c.Said, c.Better)
		resp, err := client.Complete(ctx, llm.Request{System: verifySystem, User: user, Schema: verifySchema})
		if resp != nil {
			if resp.Usage.Model != "" {
				total.Provider, total.Model = resp.Usage.Provider, resp.Usage.Model
			}
			total.InputTokens += resp.Usage.InputTokens
			total.OutputTokens += resp.Usage.OutputTokens
		}
		if err != nil {
			keep = append(keep, c)
			continue
		}
		var v struct {
			IsMistake *bool `json:"is_mistake"`
		}
		if json.Unmarshal(resp.JSON, &v) != nil || v.IsMistake == nil || *v.IsMistake {
			keep = append(keep, c)
		}
	}
	return keep, total
}
