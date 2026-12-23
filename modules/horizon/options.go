package horizon

// Options are the module's job options, also the "Grow a path" step's.
type Options struct {
	// Action is "grow" (the pipeline step), "export" or "video" (the tool's own jobs).
	Action string `json:"action"`
	// Project is the piece an internal job works on.
	Project  string  `json:"project"`
	TempoBPM float64 `json:"tempoBpm"` // 0 = from the sounds
	Bars     int     `json:"bars"`     // the song's length
	Shape    string  `json:"shape"`    // rise | wave | flat | valley | cliff | drawn | ghost
	Ghost    string  `json:"ghost"`    // a song whose shape to follow ("" = Shape)
	// Stroke is a drawn horizon as heights, left to right ("0.2 0.6 0.9 0.4").
	Stroke string `json:"stroke"` // used when Shape is "drawn"
	// Form builds an arrangement instead of following a shape: "" | edm | pop.
	Form string `json:"form"`
	// Twin also writes the piece with its horizon upside down.
	Twin bool `json:"twin"`
	// Pick keeps only the sounds that fit each other best (0 = all of them).
	Pick   int    `json:"pick"`
	Finish string `json:"finish"` // clean | club | hyperpop
	Seed   int64  `json:"seed"`
	Stems  bool   `json:"stems"`
	Scroll bool   `json:"scroll"`
	Name   string `json:"name"`
	// Export is what the tool's "export" job writes.
	Export *ExportChoice `json:"export,omitempty"`
	// Upload and FPS are the "video" job's frames.
	Upload string `json:"upload,omitempty"`
	FPS    int    `json:"fps,omitempty"`
}

// ExportChoice is what to take with you (SPEC "Export"). The unmastered mix is
// always written.
type ExportChoice struct {
	Mix         []string `json:"mix"` // wav, flac, mp3
	Stems       bool     `json:"stems"`
	SourceStems bool     `json:"sourceStems"`
	DryStems    bool     `json:"dryStems"`
	StemFormat  string   `json:"stemFormat"` // wav or flac
	MIDI        bool     `json:"midi"`
	Sheet       bool     `json:"sheet"`
	Ableton     bool     `json:"ableton"` // also a Live Set (experimental)
}

// DefaultOptions are what a new step starts with.
func DefaultOptions() Options {
	return Options{Action: "grow", Bars: 64, Shape: "rise", Finish: "clean", Seed: 1, Stems: true, Scroll: true, Name: "{name}"}
}
