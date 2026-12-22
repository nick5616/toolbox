package jam

// Options are the module's job options, also the "Replay a performance" step's.
type Options struct {
	// Action is "replay" (the pipeline step) or an internal job of the tool.
	Action  string `json:"action"`
	Project string `json:"project"`
	Session string `json:"session"`
	Version string `json:"version"` // "" = the performance as it was played
	Stems   bool   `json:"stems"`
	Name    string `json:"name"`
}

// DefaultOptions are what a new step starts with.
func DefaultOptions() Options {
	return Options{Action: "replay", Stems: true, Name: "{name}"}
}
