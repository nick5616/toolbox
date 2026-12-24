// Package overprint is Overprint (Phase 29): remix or mash up any number of
// songs, each one an ink printed over the others. SPEC.md "Overprint".
package overprint

import "toolbox/core/arrange"

// DocumentVersion is the current document format.
const DocumentVersion = 1

// Document is an Overprint sheet (projectdocs kind "overprint"). Frozen.
type Document struct {
	Version    int               `json:"version"`
	Groups     []SongGroup       `json:"groups"`
	Sounds     []Sound           `json:"sounds"`
	Keepsakes  []Fragment        `json:"keepsakes"`
	Keep       float64           `json:"keep"` // 0.05..1
	Angle      string            `json:"angle"`
	Finish     string            `json:"finish"`   // clean | club | hyperpop
	Mutation   int               `json:"mutation"` // 0..100
	HostID     string            `json:"hostId"`   // the song that lends its structure and its key ("" = none)
	Prints     []Print           `json:"prints"`
	OpenID     string            `json:"openId"` // the print being edited ("" = the wall)
	Handshakes []Handshake       `json:"handshakes"`
	OnPurpose  []arrange.Promise `json:"onPurpose"`
	AskUsed    bool              `json:"askUsed"`
	Seed       int64             `json:"seed"`
	// Recipe is what new prints are made to (nil = Plain).
	Recipe *Recipe `json:"recipe"`
	// KeyMatch is how songs are tuned to each other: "" lets them meet wherever
	// they clash least; "close" moves each up to three semitones to where it fits
	// the host's key; "exact" all the way into it; "off" leaves every song as it
	// was recorded.
	KeyMatch string `json:"keyMatch"`
	// Likes are the parts of songs she rated, for new prints.
	Likes []Like `json:"likes,omitempty"`
	// AutoName is the name the sheet gave itself ("" = she named it).
	AutoName string `json:"autoName,omitempty"`
}

// SongGroup is one song with whatever parts of it exist.
type SongGroup struct {
	ID     string       `json:"id"`
	Name   string       `json:"name"`
	Ink    string       `json:"ink"`   // an ink ID ("pink", "teal", …) or "#rrggbb"
	InkBy  string       `json:"inkBy"` // who chose it: "" nobody yet, "art" the album art, "hand"
	Tracks []Track      `json:"tracks"`
	Grid   arrange.Grid `json:"grid"`
	Key    string       `json:"key"`
	Bars   float64      `json:"bars"`
	// GridFrom is the group whose grid this one borrows ("" = its own).
	GridFrom string `json:"gridFrom"`
	// HitsOnly: not in 4/4 or drifting; usable for one-shots and textures only.
	HitsOnly bool `json:"hitsOnly"`
	// Must are the parts of this song every new print has to feature: "voice",
	// "drums", "band" (bass and everything pitched).
	Must []string `json:"must"`
}

// Track is one file of a song.
type Track struct {
	ID       string       `json:"id"`
	Path     string       `json:"path"`
	Role     arrange.Role `json:"role"`
	OffsetMs float64      `json:"offsetMs"` // against the group's grid
	GainDB   float64      `json:"gainDb"`
	LeaveAs  bool         `json:"leaveAs"`
	// Ink colours this track alone: an ink ID or "#rrggbb" ("" = its song's).
	Ink string `json:"ink"`
}

// Sound is a loose sound.
type Sound struct {
	ID     string       `json:"id"`
	Path   string       `json:"path"`
	Kind   string       `json:"kind"` // one-shot | loop | riser | texture | vocal-tag
	Hit    string       `json:"hit"`  // one-shots: kick | snare | hat | clap | perc | ""
	Use    string       `json:"use"`  // must | can | hand
	Bars   float64      `json:"bars"`
	Key    string       `json:"key"`
	Grid   arrange.Grid `json:"grid"`
	GainDB float64      `json:"gainDb"`
}

// Fragment is a keepsake: a piece of a song worth saving.
type Fragment struct {
	ID    string  `json:"id"`
	Group string  `json:"group"`
	Track string  `json:"track"` // "" = every track
	Bar   float64 `json:"bar"`   // in the group's own bars
	Bars  float64 `json:"bars"`
	Name  string  `json:"name"`
}

// Print is one version.
type Print struct {
	ID        string            `json:"id"`
	Name      string            `json:"name"`
	Parents   []string          `json:"parents"`
	Seed      int64             `json:"seed"`
	BPM       float64           `json:"bpm"`
	Bars      float64           `json:"bars"`
	Key       string            `json:"key"`
	Shifts    []Shift           `json:"shifts"`
	Handshake string            `json:"handshake"`
	Angle     string            `json:"angle"`
	Finish    string            `json:"finish"`
	Blocks    []arrange.Block   `json:"blocks"`
	Sections  []arrange.Section `json:"sections"`
	Locked    []string          `json:"locked"`  // lanes or block IDs
	State     string            `json:"state"`   // hung | kept | torn
	BestBar   float64           `json:"bestBar"` // where its best eight seconds start
	Reason    string            `json:"reason"`
	Outside   bool              `json:"outside"` // from outside your taste
	FromAsk   bool              `json:"fromAsk"`

	// What is laid over the blocks when the print is heard. None of it changes a
	// block, so all of it can be taken off again.
	Mix       []LaneMix `json:"mix"`
	Swing     float64   `json:"swing"`     // 0..1; 1 = triplet feel
	SwingGrid int       `json:"swingGrid"` // 8 or 16; 0 = 16
	Twists    []Twist   `json:"twists"`
	// Songs are the songs of a set, in order: each starts at a section and runs to
	// the next one's. None = the print is one song.
	Songs []PrintSong `json:"songs,omitempty"`
	// Tunes are the sections with a key or a tempo of their own.
	Tunes []Tune    `json:"tunes,omitempty"`
	Drums *Drumming `json:"drums"` // the pattern as it was last laid
	// Density is how full the print is, 0..1 (0 = as it was made).
	Density float64 `json:"density"`
	// Sauce is what is poured over it (nil = none).
	Sauce *Sauce `json:"sauce,omitempty"`
	// Brilliance is what the engine has thought of for it (nil = nothing).
	Brilliance *Brilliance `json:"brilliance,omitempty"`
	// Recipe is what it was made to (nil = Plain).
	Recipe *Recipe `json:"recipe"`
}

// LaneMix is how one track or loose sound sits on one print.
type LaneMix struct {
	Source string  `json:"source"`
	GainDB float64 `json:"gainDb"`
	// Groove: "" = voices stay straight and everything else swings; "swing" or
	// "straight" says so for this one.
	Groove string `json:"groove"`
	// Presence is how much of the print this track is in, 0..1 (nil = as it was
	// laid).
	Presence *float64 `json:"presence"`
	// Effects are this track's own chain, in order.
	Effects []LaneEffect `json:"effects"`
	// Key is how it is tuned: "" with its song, "own" as recorded, "hand" at
	// Semitones.
	Key       string  `json:"key"`
	Semitones float64 `json:"semitones"`
	// Voice and Tone are what that does to its formants (arrange.Source).
	Voice string  `json:"voice"`
	Tone  float64 `json:"tone"`
	// Rested are blocks presence or density has taken off the print, waiting to
	// come back; their bars count from their section.
	Rested []arrange.Block `json:"rested,omitempty"`
}

// LaneEffect is one device in a track's chain.
type LaneEffect struct {
	ID     string             `json:"id"`     // unique in the print; its sound carries over edits
	Device string             `json:"device"` // a device in blocks/dsp
	Off    bool               `json:"off"`
	Params map[string]float64 `json:"params"` // real values; missing = default
}

// Twist is one thing done to a whole print (or part of it). They stack, in order.
type Twist struct {
	ID     string  `json:"id"` // a TwistKind
	Amount float64 `json:"amount"`
	Seed   int64   `json:"seed"`
	Off    bool    `json:"off"`
	// Set are the dials moved by hand, by TwistDial ID ("from" and "to" are the
	// print bars it works between). A dial that isn't here follows Amount.
	Set map[string]float64 `json:"set,omitempty"`
}

// PrintSong is one song of a set.
type PrintSong struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Section string `json:"section"` // the one it starts with
}

// Tune is what one section does differently from its print.
type Tune struct {
	Section string `json:"section"`
	// BPM is its tempo (0 = the print's). Glide moves through it from the tempo
	// before to the tempo after, a bar at a time.
	BPM   float64 `json:"bpm"`
	Glide bool    `json:"glide"`
	// Host is the song the others are tuned to here ("" = the print's), Key a key
	// for every song instead, and Match how: "" | close | exact | off, as
	// Document.KeyMatch.
	Host  string `json:"host"`
	Key   string `json:"key"`
	Match string `json:"match"`
	// Ease is over how many of the last bars before it the tempo leans over into
	// its own (0 = at once).
	Ease float64 `json:"ease,omitempty"`
}

// Shift is semitones for one group.
type Shift struct {
	Group     string  `json:"group"`
	Semitones float64 `json:"semitones"`
}

// Handshake is a place two songs already know each other.
type Handshake struct {
	ID     string  `json:"id"`
	Kind   string  `json:"kind"` // same-word | same-tune | same-walk | answer | same-feet | lock-and-key | same-breath
	A      string  `json:"a"`    // group IDs
	B      string  `json:"b"`
	ABar   float64 `json:"aBar"`
	BBar   float64 `json:"bBar"`
	Bars   float64 `json:"bars"`
	Rarity float64 `json:"rarity"` // 0..1; rare ones rank higher
	Shift  float64 `json:"shift"`  // semitones on B that make it fit
	Why    string  `json:"why"`    // "Both land on “home”"
}

// DefaultKeep is how much of an original a hand-picked strange angle may lend:
// all of it. The records themselves never ration.
const DefaultKeep = 1.0

// NewDocument is an empty sheet.
func NewDocument() Document {
	return Document{
		Version: DocumentVersion, Groups: []SongGroup{}, Sounds: []Sound{}, Keepsakes: []Fragment{},
		Keep: DefaultKeep, Finish: "clean", Mutation: 35, Prints: []Print{}, Handshakes: []Handshake{},
		OnPurpose: []arrange.Promise{}, Seed: 1,
	}
}
