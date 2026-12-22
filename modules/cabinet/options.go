package cabinet

// Options are the module's job options, also the "Run through an effect" step's.
type Options struct {
	Effect string `json:"effect"`
	Preset string `json:"preset"`
	// Params are real values by knob; missing = the preset's.
	Params map[string]float64 `json:"params"`
	// CurvesJSON draws knobs over the file: {"crack":[{"at":0,"v":0},{"at":1,"v":1}]} (both 0..1). "" = still.
	CurvesJSON string  `json:"curvesJson"`
	Seed       int64   `json:"seed"`
	Tail       float64 `json:"tail"` // seconds kept after the end
	Name       string  `json:"name"`
	// Rack runs a whole stack, in order, instead of the one effect above.
	Rack []Slot `json:"rack,omitempty"`
}

// DefaultOptions are what a new step starts with.
func DefaultOptions() Options {
	return Options{Effect: "geode", Params: map[string]float64{}, Seed: 1, Tail: 4, Name: "{name} ({effect})"}
}
