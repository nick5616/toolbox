package overprint

// Options are the module's job options, also the "Pull a print" step's.
type Options struct {
	// Action is "print" (the pipeline step) or an internal job of the tool.
	Action   string  `json:"action"`
	Project  string  `json:"project"`
	Angle    string  `json:"angle"`
	Finish   string  `json:"finish"`   // clean | club | hyperpop
	Mutation int     `json:"mutation"` // 0..100
	Keep     float64 `json:"keep"`     // 0.05..1
	Seed     int64   `json:"seed"`
	Stems    bool    `json:"stems"`
	Name     string  `json:"name"`
}

// DefaultOptions are what a new step starts with.
func DefaultOptions() Options {
	return Options{Action: "print", Angle: "between-the-words", Finish: "clean", Mutation: 35, Keep: DefaultKeep, Seed: 1, Stems: true, Name: "{name}"}
}
