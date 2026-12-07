package jobs

import (
	"strings"
	"testing"

	"github.com/erickdsama/ingleis/worker/internal/audio"
)

// The explanations follow the interface language: Spanish by default, English once the app is.
func TestFeedbackLanguageFollowsTheInterface(t *testing.T) {
	en, es := "en", "es"
	for lang, want := range map[*string]string{nil: `feedback_language="Spanish"`, &es: `feedback_language="Spanish"`, &en: `feedback_language="English"`} {
		got := BuildUserPrompt(&sessionCtx{Mode: "free", UILanguage: lang}, nil, audio.Delivery{}, []string{"articles"})
		if !strings.Contains(got, want) {
			t.Errorf("ui_language %v: want %s in\n%s", lang, want, got)
		}
	}
}
