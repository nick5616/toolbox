package horizon

// Options are the module's job options, also the "Grow a path" step's.
type Options struct {
	// Action is "grow" (the pipeline step) or an internal job of the tool.
	Action string `json:"action"`
	// Project is the piece an internal job works on.
	Project  string  `json:"project"`
	TempoBPM float64 `json:"tempoBpm"` // 0 = from the sounds
	Bars     int     `json:"bars"`     // the song's length
	Shape    string  `json:"shape"`    // rise | wave | flat | valley | cliff | ghost
	Ghost    string  `json:"ghost"`    // a song whose shape to follow ("" = Shape)
	Finish   string  `json:"finish"`   // clean | club | hyperpop
	Seed     int64   `json:"seed"`
	Stems    bool    `json:"stems"`
	Scroll   bool    `json:"scroll"`
	Name     string  `json:"name"`
}

// DefaultOptions are what a new step starts with.
func DefaultOptions() Options {
	return Options{Action: "grow", Bars: 64, Shape: "rise", Finish: "clean", Seed: 1, Stems: true, Scroll: true, Name: "{name}"}
}
