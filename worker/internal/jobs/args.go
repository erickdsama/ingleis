package jobs

// Job kinds and JSON args must match api/app/queue.py.

type EvaluateSessionArgs struct {
	SessionID string `json:"session_id"`
	// Cheap is set by the API when the learner's monthly budget is spent: evaluate with CheapModel.
	Cheap bool `json:"cheap,omitempty"`
}

func (EvaluateSessionArgs) Kind() string { return "evaluate_session" }
