// Package horizon is Horizon (Phase 29): arrange your own sounds into a whole
// song by painting it as one long landscape. SPEC.md "Horizon".
package horizon

import "toolbox/core/arrange"

// DocumentVersion is the current document format.
const DocumentVersion = 1

// Document is a Horizon piece (projectdocs kind "horizon"). Frozen.
type Document struct {
	Version  int             `json:"version"`
	TempoBPM float64         `json:"tempoBpm"`
	Key      string          `json:"key"`
	Horizon  []arrange.Point `json:"horizon"`
	Pin      *Pin            `json:"pin"`
	Parts    []Part          `json:"parts"`
	Paths    []Path          `json:"paths"` // a tree: taken and not taken
	ActiveID string          `json:"activeId"`
	Ghosts   []GhostRef      `json:"ghosts"`
	Plots    []Plot          `json:"plots"`
	// Finish is the master's character; OnPurpose switches promises off for the piece.
	Finish    string            `json:"finish"`
	OnPurpose []arrange.Promise `json:"onPurpose"`
	// Dares are the dares dealt here, newest last.
	Dares     []DareUse         `json:"dares"`
	SoundOff  bool              `json:"soundOff"`
	Lingered  bool              `json:"lingered"` // Linger was offered once already
	AskUsed   bool              `json:"askUsed"`  // a chosen edit came from Ask
	Seed      int64             `json:"seed"`
	PathNames map[string]string `json:"pathNames"`
}

// Pin is the loved moment: the parts that were playing, and where it sits.
type Pin struct {
	Bar   float64  `json:"bar"`
	Bars  float64  `json:"bars"`
	Parts []string `json:"parts"`
	Name  string   `json:"name"`
}

// Part is one of your sounds.
type Part struct {
	ID      string       `json:"id"`
	Path    string       `json:"path"`
	Name    string       `json:"name"`
	Role    arrange.Role `json:"role"`
	Bars    float64      `json:"bars"` // 0 = one-shot
	Key     string       `json:"key"`
	Grid    arrange.Grid `json:"grid"`
	LeaveAs bool         `json:"leaveAs"`
	Friends []string     `json:"friends"`
	GainDB  float64      `json:"gainDb"`
	Color   int          `json:"color"` // pigment slot, assigned once
	// Effects are this sound's own chain, in order, on the whole way through.
	Effects []PartEffect `json:"effects,omitempty"`
}

// PartEffect is one device in a part's chain.
type PartEffect struct {
	ID     string             `json:"id"`     // unique in the piece; its sound carries over edits
	Device string             `json:"device"` // a device in blocks/dsp
	Off    bool               `json:"off"`
	Params map[string]float64 `json:"params"` // real values; missing = default
}

// Path is one way the song can go. A child shares its parent's blocks before AtBar.
type Path struct {
	ID       string            `json:"id"`
	ParentID string            `json:"parentId"`
	AtBar    float64           `json:"atBar"`
	Kind     string            `json:"kind"` // stay | turn | leap | drawn | ending | ask | dare | jam
	Seed     int64             `json:"seed"`
	Bars     float64           `json:"bars"` // the song's length on this path
	Blocks   []arrange.Block   `json:"blocks"`
	Sections []arrange.Section `json:"sections"`
	Locked   []string          `json:"locked"` // block or part IDs
	Reason   string            `json:"reason"` // one line: what it does
}

// GhostRef lays a finished song's shape under this one. It carries no audio.
type GhostRef struct {
	ID       string         `json:"id"`
	Name     string         `json:"name"`
	Path     string         `json:"path"`
	Bars     float64        `json:"bars"`
	Energy   []float32      `json:"energy"` // per bar
	Turns    []arrange.Turn `json:"turns"`
	Full     []float32      `json:"full"`     // share of parts playing, per bar
	Stretch  bool           `json:"stretch"`  // drawn over the whole piece instead of bar for bar
	Betrayed float64        `json:"betrayed"` // from this bar on, do the opposite (-1 = no)
	Opacity  float64        `json:"opacity"`
}

// Plot is an empty place with a note about the sound that would live there.
type Plot struct {
	ID       string       `json:"id"`
	Bar      float64      `json:"bar"`
	Bars     float64      `json:"bars"`
	Key      string       `json:"key"`
	Role     arrange.Role `json:"role"`
	Note     string       `json:"note"`
	FilledBy string       `json:"filledBy"`
}

// DareUse is a dealt dare.
type DareUse struct {
	Dare  string  `json:"dare"`
	AtBar float64 `json:"atBar"`
	Path  string  `json:"path"` // the path it made
	Kept  bool    `json:"kept"`
}

// NewDocument is an empty piece.
func NewDocument() Document {
	root := Path{ID: "root", Kind: "drawn", Seed: 1, Blocks: []arrange.Block{}, Sections: []arrange.Section{}, Locked: []string{}}
	return Document{
		Version: DocumentVersion, TempoBPM: 120, Horizon: []arrange.Point{}, Parts: []Part{},
		Paths: []Path{root}, ActiveID: root.ID, Ghosts: []GhostRef{}, Plots: []Plot{},
		Finish: "clean", OnPurpose: []arrange.Promise{}, Dares: []DareUse{}, Seed: 1, PathNames: map[string]string{},
	}
}
