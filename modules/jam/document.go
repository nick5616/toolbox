// Package jam is Jam (Phase 29): a live stage where you play with stems by
// hand and keep every move you make. SPEC.md "Jam".
package jam

import "toolbox/core/arrange"

// DocumentVersion is the current document format.
const DocumentVersion = 1

// Document is a Jam (projectdocs kind "jam"). Frozen.
type Document struct {
	Version  int       `json:"version"`
	Channels []Channel `json:"channels"`
	TempoBPM float64   `json:"tempoBpm"`
	Key      string    `json:"key"`
	Sessions []Session `json:"sessions"`
	Bindings []Binding `json:"bindings"`
	Snap     string    `json:"snap"` // off | beat | bar
	// Deep are the Deep End instruments and Cabinet effects on the stage.
	Deep     []Placed             `json:"deep"`
	HotCues  map[string][]Cue     `json:"hotCues"` // by side "a" | "b"
	Scenes   []Scene              `json:"scenes"`  // the morph pad's four states
	Chords   []arrange.SoundChord `json:"chords"`
	Sections []arrange.Section    `json:"sections"`
	Seed     int64                `json:"seed"`
	// Streams are the faders: any set of channels (a channel's Side is its
	// stream). Empty in an older Jam, whose sides are its streams.
	Streams []Stream `json:"streams"`
	// Strict: a fader moves nothing but itself.
	Strict bool `json:"strict"`
	// Limits are how many of a kind may play at once: "voice", "drums", "bass",
	// "music" and "all" (0 = any number; missing = as Jam comes).
	Limits map[string]int `json:"limits,omitempty"`
	// Chains are each stream's and each channel's own effects, by their ID.
	Chains map[string][]Fx `json:"chains"`
	// Queue is what comes in next.
	Queue []Queued `json:"queue"`
	// KeyMatch is how the songs follow KeyHost (a stream): "" = every song in its
	// own key, "close" up to three semitones, "exact" all the way.
	KeyMatch string `json:"keyMatch"`
	KeyHost  string `json:"keyHost"`
}

// Tune is one channel's own tuning. Key: "" with its song, "own" as recorded,
// "hand" at Semitones; Voice and Tone as arrange.Source has them.
type Tune struct {
	Key       string  `json:"key"`
	Semitones float64 `json:"semitones"`
	Voice     string  `json:"voice"`
	Tone      float64 `json:"tone"`
}

// Stream is one fader with its own transport and chain.
type Stream struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Color string  `json:"color"`
	Fader float64 `json:"fader"` // 0..1
	Muted bool    `json:"muted"`
	// Key is the song's key when she corrected it ("" = as it was heard).
	Key string `json:"key"`
	// Free: not kept on the beat. Nudge: moved against the others by hand, seconds.
	Free  bool    `json:"free,omitempty"`
	Nudge float64 `json:"nudge,omitempty"`
}

// Fx is one device in a stream's or a channel's chain.
type Fx struct {
	ID     string             `json:"id"`
	Device string             `json:"device"`
	Off    bool               `json:"off"`
	Params map[string]float64 `json:"params"`
}

// Queued is a song waiting to come in.
type Queued struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	Paths []string `json:"paths"`
}

// Channel is one stem on the stage.
type Channel struct {
	ID   string       `json:"id"`
	Name string       `json:"name"`
	Path string       `json:"path"`
	Role arrange.Role `json:"role"`
	Side string       `json:"side"` // its stream: a, b, s3, …
	// ShiftSec is how far along its stream's timeline it reads (a moved stem).
	ShiftSec float64      `json:"shiftSec"`
	Group    string       `json:"group"`
	Grid     arrange.Grid `json:"grid"`
	GainDB   float64      `json:"gainDb"`
	Tune     Tune         `json:"tune"`
}

// Placed is an instrument standing on the stage.
type Placed struct {
	ID      string             `json:"id"`
	Device  string             `json:"device"`
	Targets []string           `json:"targets"` // channel IDs, "a", "b" or "master"
	Params  map[string]float64 `json:"params"`
	X       float64            `json:"x"` // 0..1 on the stage
	Y       float64            `json:"y"`
	Seed    int64              `json:"seed"`
	Plain   bool               `json:"plain"` // shown as ordinary controls
}

// Cue is a hot cue, in session bars of its side.
type Cue struct {
	Slot int     `json:"slot"`
	Bar  float64 `json:"bar"`
	Name string  `json:"name"`
}

// Scene is a snapshot of the whole board.
type Scene struct {
	Slot   int                `json:"slot"`
	Values map[string]float64 `json:"values"` // "<target>/<control>" → value
}

// Session is one recording and everything made from it.
type Session struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Recording string    `json:"recording"` // the untouched WAV
	RawLog    string    `json:"rawLog"`    // every control change (JSON lines)
	LengthMs  float64   `json:"lengthMs"`
	StartedAt int64     `json:"startedAt"`
	Kept      bool      `json:"kept"` // unkept sessions go after 7 days
	Versions  []Version `json:"versions"`
}

// Version is an edited performance. The recording is never changed.
type Version struct {
	ID    string    `json:"id"`
	Name  string    `json:"name"`
	Moves []Gesture `json:"moves"`
	Cuts  []Cut     `json:"cuts"`
}

// Gesture is one move, in session time: the tempo can be played too.
type Gesture struct {
	ID         string  `json:"id"`
	Control    string  `json:"control"` // "filter", "geode.crack"
	Target     string  `json:"target"`  // channel, side or master
	StartMs    float64 `json:"startMs"`
	DurationMs float64 `json:"durationMs"`
	From       float64 `json:"from"` // 0..1
	To         float64 `json:"to"`
	Curve      []Point `json:"curve"`
	Raw        []Point `json:"raw"` // the untouched path, so the feel can come back
	Seed       int64   `json:"seed"`
	Layer      int     `json:"layer"`
	Off        bool    `json:"off"`
}

// Point is one point of a gesture: T is 0..1 of its duration, V 0..1 of the control.
type Point struct {
	T float64 `json:"t"`
	V float64 `json:"v"`
}

// Cut is removed time: everything after it moves up.
type Cut struct {
	ID      string  `json:"id"`
	StartMs float64 `json:"startMs"`
	EndMs   float64 `json:"endMs"`
}

// Binding ties a hardware control to a control on the board.
type Binding struct {
	ID      string `json:"id"`
	Device  string `json:"device"`  // the MIDI input's name ("" = any)
	Message string `json:"message"` // "cc:21:1" (kind:number:channel), "note:36:10"
	Control string `json:"control"`
	Target  string `json:"target"`
	Mode    string `json:"mode"` // absolute | relative | toggle | hold
}

// SavedMove is a gesture kept in the personal library (<support>/arrange/moves.json),
// available in Horizon and Overprint as arrange.MoveSaved.
type SavedMove struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	SavedAt  int64     `json:"savedAt"`
	Bars     float64   `json:"bars"`
	TempoBPM float64   `json:"tempoBpm"`
	Moves    []Gesture `json:"moves"` // StartMs from the first one
}

// NewDocument is an empty stage.
func NewDocument() Document {
	return Document{
		Version: DocumentVersion, Channels: []Channel{}, TempoBPM: 120, Sessions: []Session{}, Bindings: []Binding{},
		Snap: "beat", Deep: []Placed{}, HotCues: map[string][]Cue{}, Scenes: []Scene{}, Chords: []arrange.SoundChord{},
		Sections: []arrange.Section{}, Seed: 1,
		Streams: []Stream{}, Chains: map[string][]Fx{}, Queue: []Queued{},
	}
}
