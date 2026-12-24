package arrange

// Track is what the engine's arrange.prepare returns for one file, cached by
// file key in cache/arrange/ (SPEC "Analysis"). Bars and beats follow Grid.
type Track struct {
	Version    int     `json:"version"`
	FileKey    string  `json:"fileKey"`
	DurationMs float64 `json:"durationMs"`
	Grid       Grid    `json:"grid"`
	Key        string  `json:"key"`      // "D minor" ("" = unpitched)
	KeyConf    float64 `json:"keyConf"`  // 0..1
	Loudness   float64 `json:"loudness"` // LUFS
	PeakDB     float64 `json:"peakDb"`
	Silent     bool    `json:"silent"`
	// Chroma is 12 pitch-class energies per beat (C first), beats × 12.
	Chroma [][]float32 `json:"chroma"`
	// Chords is one label per beat ("Dm", "Bb", "" = none).
	Chords []string `json:"chords"`
	// Bands is energy per bar in five bands (sub, low, mid, high-mid, high).
	Bands [][]float32 `json:"bands"`
	// Energy is loudness per bar, 0..1 within the file.
	Energy  []float32 `json:"energy"`
	Notes   []Note    `json:"notes"`   // melody (pYIN), voices and leads only
	Phrases []Phrase  `json:"phrases"` // vocal phrases
	Words   []Word    `json:"words"`   // when a transcript exists
	// Sung are words read since (Overprint puts them here); never saved.
	Sung []Word `json:"-"`
	// HitsMs are onsets at audio rate with strengths 0..1.
	HitsMs  []float64 `json:"hitsMs"`
	HitsAmt []float32 `json:"hitsAmt"`
	// Turns are bars where the song clearly changes (ghosts).
	Turns []Turn `json:"turns"`
	Body  Body   `json:"body"`
}

// Note is a melody note.
type Note struct {
	AtMs  float64 `json:"atMs"`
	Ms    float64 `json:"ms"`
	Pitch float64 `json:"pitch"` // MIDI note number, fractional
	Amt   float32 `json:"amt"`
}

// Phrase is a sung line, with its pickup and the breath after it.
type Phrase struct {
	StartMs float64 `json:"startMs"`
	EndMs   float64 `json:"endMs"`
	Bar     float64 `json:"bar"`   // the bar it belongs to (its first stressed note)
	GapMs   float64 `json:"gapMs"` // silence after it
}

// Word is a transcribed word.
type Word struct {
	Text    string  `json:"text"`
	StartMs float64 `json:"startMs"`
	EndMs   float64 `json:"endMs"`
}

// Turn is a place a song changes.
type Turn struct {
	Bar    float64 `json:"bar"`
	Amount float64 `json:"amount"` // 0..1
	Kind   string  `json:"kind"`   // "enter" | "leave" | "transform"
}
