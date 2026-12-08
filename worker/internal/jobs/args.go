package jobs

// Job kinds and JSON args must match api/app/queue.py.

type EvaluateSessionArgs struct {
	SessionID string `json:"session_id"`
	// Cheap is set by the API when the learner's monthly budget is spent: evaluate with CheapModel.
	Cheap bool `json:"cheap,omitempty"`
}

func (EvaluateSessionArgs) Kind() string { return "evaluate_session" }

// PlanScenariosArgs asks for a new batch of personal work situations for one learner.
type PlanScenariosArgs struct {
	UserID string `json:"user_id"`
}

func (PlanScenariosArgs) Kind() string { return "plan_scenarios" }

// TranscribeMeetingArgs: an uploaded meeting to transcribe and split into voices.
type TranscribeMeetingArgs struct {
	SessionID string `json:"session_id"`
}

func (TranscribeMeetingArgs) Kind() string { return "transcribe_meeting" }
