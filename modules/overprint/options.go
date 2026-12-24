package overprint

// Options are the module's job options, also the "Pull a print" step's.
type Options struct {
	// Action is "print" (the pipeline step), "export", "lanes" or "clip" (the tool's own jobs).
	Action   string  `json:"action"`
	Project  string  `json:"project"`
	Angle    string  `json:"angle"`
	Finish   string  `json:"finish"`   // clean | club | hyperpop
	Mutation int     `json:"mutation"` // 0..100
	Keep     float64 `json:"keep"`     // 0.05..1
	Seed     int64   `json:"seed"`
	Stems    bool    `json:"stems"`
	Name     string  `json:"name"`
	// AskGrid makes the pipeline step wait in Needs you while a song's beat grid
	// is a guess; off = print with the guess.
	AskGrid bool `json:"askGrid"`
	// Picture also saves the print as a two-ink picture.
	Picture bool `json:"picture"`
	// Doc, Print and Export describe what the "export" action writes.
	Doc    *Document      `json:"doc,omitempty"`
	Print  string         `json:"print,omitempty"`
	Export *ExportChoices `json:"export,omitempty"`
	// Clip is what the "clip" action films.
	Clip *ClipChoice `json:"clip,omitempty"`
	// Lanes are the sources the "lanes" action writes to one file.
	Lanes []string `json:"lanes,omitempty"`
}

// ExportChoices are the export sheet's ticks.
type ExportChoices struct {
	Mix         []string `json:"mix"` // wav, flac, mp3
	Stems       bool     `json:"stems"`
	SourceStems bool     `json:"sourceStems"`
	DryStems    bool     `json:"dryStems"`
	StemFormat  string   `json:"stemFormat"`
	MIDI        bool     `json:"midi"`
	Ableton     bool     `json:"ableton"` // also an Ableton project
	// Pictures are PNGs the window drew, to go beside the sound.
	Pictures []string `json:"pictures"`
}

// DefaultOptions are what a new step starts with.
func DefaultOptions() Options {
	return Options{Action: "print", Angle: "", Finish: "clean", Mutation: 35, Keep: DefaultKeep, Seed: 1, Stems: true, AskGrid: true, Picture: true, Name: "{name}"}
}
