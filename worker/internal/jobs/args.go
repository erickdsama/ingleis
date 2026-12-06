package jobs

// Job kinds and JSON args must match api/app/queue.py.

type EvaluateSessionArgs struct {
	SessionID string `json:"session_id"`
}

func (EvaluateSessionArgs) Kind() string { return "evaluate_session" }
