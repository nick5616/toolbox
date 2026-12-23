package jam

// Options are the module's job options, also the "Replay a performance" step's.
type Options struct {
	// Action is what the pipeline step does: "replay" a performance, or "stage"
	// the files as a new Jam with hot cues.
	Action  string `json:"action"`
	Project string `json:"project"`
	Session string `json:"session"`
	Version string `json:"version"` // "" = the performance as it was played
	// Moves is a ready-made set of moves to replay instead of a saved session:
	// "" | strip-back | filter-ride | call-and-answer.
	Moves string `json:"moves"`
	Stems bool   `json:"stems"`
	Name    string `json:"name"`
}

// DefaultOptions are what a new step starts with.
func DefaultOptions() Options {
	return Options{Action: "replay", Stems: true, Name: "{name}"}
}
