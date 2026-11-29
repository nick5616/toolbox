package picks

import (
	"fmt"
	"strings"

	"toolbox/core"
	cs "toolbox/core/contactsheet"
)

// Rect is a box; in PickItem.Faces it is normalised 0..1 to the picture.
type Rect = cs.Rect

// PickState is what the user (or a suggestion) decided about a picture.
type PickState string

const (
	StateNone      PickState = "none"
	StatePicked    PickState = "picked"
	StateRejected  PickState = "rejected"
	StateNotThis   PickState = "not-this"  // soft reject: lost a compare or a narrow round
	StateSuggested PickState = "suggested" // proposed by Suggest; not a pick until accepted
)

// Doc is a picks session (projectdocs kind "picks", SPEC §2.3).
type Doc struct {
	Version int     `json:"version"` // 1
	Name    string  `json:"name"`
	Target  int     `json:"target"` // N, 1..500
	Note    string  `json:"note"`   // for the photographer
	Items   []Item  `json:"items"`  // input order
	Setups  []Group `json:"setups"` // computed by analysis; recomputed on Regroup
	Bursts  []Group `json:"bursts"`
	Rounds  []Round `json:"rounds"` // narrow history (undo pops)
	// Analyzed is when quality and groups were last computed (Unix ms; 0 =
	// not yet, the analysis job is running or failed).
	Analyzed int64 `json:"analyzed"`
	// Signals says what grouping used: "similarity" (SigLIP vectors),
	// "faces" (face boxes found), always "look" (dHash/colour layout).
	Signals []string `json:"signals"`
	// Done is set by the user's "Done" (pipeline "Ask me" steps continue).
	Done bool `json:"done"`
	// Link ties the session to a waiting pipeline step ("" for none).
	Link *PipelineLink `json:"link,omitempty"`
}

// PipelineLink names the pipeline cell a session was made for.
type PipelineLink struct {
	RunID  string `json:"runId"`
	StepID string `json:"stepId"`
	Item   int    `json:"item"`
}

// Item is one picture of the session.
type Item struct {
	Path     string    `json:"path"`
	Camera   string    `json:"camera"` // "DSC09967.ARW" from a sheet manifest, else the file name
	State    PickState `json:"state"`
	Stars    int       `json:"stars"` // 0..5
	Note     string    `json:"note"`
	Setup    int       `json:"setup"`    // index into Doc.Setups (-1 = not grouped yet)
	Burst    int       `json:"burst"`    // index into Doc.Bursts (-1 = not grouped yet)
	Focus    float64   `json:"focus"`    // 0..1, §4.4 (-1 = unknown)
	Exposure float64   `json:"exposure"` // 0..1, 1 = no clipping (-1 = unknown)
	Faces    []Rect    `json:"faces"`    // normalised boxes, for zoom only
	W        int       `json:"w"`        // pixel size (0 = unknown)
	H        int       `json:"h"`
}

// Group is a setup or a burst: item indexes in shooting order.
type Group struct {
	ID    int    `json:"id"`
	Name  string `json:"name"` // "Setup 3" (bursts: "")
	Items []int  `json:"items"`
}

// Round is one narrow question: A vs B, Winner is A or B.
type Round struct {
	A      int   `json:"a"`
	B      int   `json:"b"`
	Winner int   `json:"winner"`
	At     int64 `json:"at"` // Unix ms
}

// Limits.
const (
	DocVersion    = 1
	MaxItems      = 5000
	MaxTarget     = 500
	DefaultTarget = 20
	MaxNote       = 500
)

// NewDoc makes a session over paths (cameras from sheet manifests).
func NewDoc(name string, paths []string, target int) Doc {
	d := Doc{Version: DocVersion, Name: name, Target: target, Items: make([]Item, 0, len(paths)),
		Setups: []Group{}, Bursts: []Group{}, Rounds: []Round{}, Signals: []string{}}
	for _, p := range paths {
		d.Items = append(d.Items, Item{Path: p, Camera: cs.CameraName(p), State: StateNone, Setup: -1, Burst: -1,
			Focus: -1, Exposure: -1, Faces: []Rect{}})
	}
	return d
}

// Normalize fills nil slices (the wire never carries null for them).
func (d *Doc) Normalize() {
	if d.Items == nil {
		d.Items = []Item{}
	}
	if d.Setups == nil {
		d.Setups = []Group{}
	}
	if d.Bursts == nil {
		d.Bursts = []Group{}
	}
	if d.Rounds == nil {
		d.Rounds = []Round{}
	}
	if d.Signals == nil {
		d.Signals = []string{}
	}
	for i := range d.Items {
		if d.Items[i].Faces == nil {
			d.Items[i].Faces = []Rect{}
		}
		if d.Items[i].State == "" {
			d.Items[i].State = StateNone
		}
	}
	for _, gs := range [][]Group{d.Setups, d.Bursts} {
		for i := range gs {
			if gs[i].Items == nil {
				gs[i].Items = []int{}
			}
		}
	}
}

// Validate checks a document from the UI.
func (d Doc) Validate() error {
	bad := func(field, msg string) error { return core.ValidationError(msg, map[string]string{field: msg}) }
	if strings.TrimSpace(d.Name) == "" {
		return bad("name", "Give the session a name")
	}
	if d.Target < 1 || d.Target > MaxTarget {
		return bad("target", fmt.Sprintf("Choose 1 to %d pictures", MaxTarget))
	}
	if len(d.Items) == 0 {
		return bad("items", "Add pictures to choose from")
	}
	if len(d.Items) > MaxItems {
		return bad("items", fmt.Sprintf("A session holds up to %d pictures", MaxItems))
	}
	if len([]rune(d.Note)) > MaxNote*4 {
		return bad("note", "The note is too long")
	}
	for i, it := range d.Items {
		switch it.State {
		case StateNone, StatePicked, StateRejected, StateNotThis, StateSuggested:
		default:
			return bad("items", fmt.Sprintf("Picture %d has an unknown state %q", i+1, it.State))
		}
		if it.Stars < 0 || it.Stars > 5 {
			return bad("items", fmt.Sprintf("Picture %d has %d stars", i+1, it.Stars))
		}
		if len([]rune(it.Note)) > MaxNote {
			return bad("items", fmt.Sprintf("The note on picture %d is too long", i+1))
		}
		if it.Setup >= len(d.Setups) || it.Burst >= len(d.Bursts) {
			return bad("items", fmt.Sprintf("Picture %d is in a group that doesn't exist", i+1))
		}
	}
	for _, r := range d.Rounds {
		if r.A < 0 || r.A >= len(d.Items) || r.B < 0 || r.B >= len(d.Items) || (r.Winner != r.A && r.Winner != r.B) {
			return bad("rounds", "A compare round points at a missing picture")
		}
	}
	return nil
}

// Picked returns the picked items' indexes in input order.
func (d Doc) Picked() []int {
	out := []int{}
	for i, it := range d.Items {
		if it.State == StatePicked {
			out = append(out, i)
		}
	}
	return out
}
