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
	// Rank is the "This or this?" ranking of every picture (nil = not started).
	Rank *Ranking `json:"rank,omitempty"`
}

// Ranking is a ranking of the session's pictures built by asking the user
// "This or this?": each picture in Order is placed into Ranked by a search
// that starts where similar pictures ended up. The UI runs the search
// (frontend/src/tools/picks/rank.ts); Answers replays it exactly, so Undo is
// "drop the last letter". Go only checks it and reads Ranked (export order).
type Ranking struct {
	// Version is RankVersion. A ranking of another version keeps Ranked but
	// can't be replayed (the UI starts placing the next picture afresh).
	Version int `json:"version"`
	// Order is every picture in the order it joins the ranking (fixed at start:
	// the likely best first, so the top settles first).
	Order []int `json:"order"`
	// Prior is the first guess per picture (by item index, 0..10000), fixed at start.
	Prior []int `json:"prior"`
	// Answers holds one letter per answer, oldest first: "b" the picture being
	// placed is better, "w" worse, "s" about the same.
	Answers string `json:"answers"`
	// Exact is how many top places get an exact order (0 = every place).
	// A picture that doesn't make the top Exact goes below it after one
	// question, in the order it came.
	Exact int `json:"exact"`
	// Ranked is the ranking so far, best first (item indexes).
	Ranked []int `json:"ranked"`
	// Started is when the ranking began (Unix ms).
	Started int64 `json:"started"`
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
	RankVersion   = 1
	// MaxAnswers bounds a ranking's answers (5,000 pictures need about 60,000).
	MaxAnswers = 200000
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
	if r := d.Rank; r != nil {
		if r.Order == nil {
			r.Order = []int{}
		}
		if r.Prior == nil {
			r.Prior = []int{}
		}
		if r.Ranked == nil {
			r.Ranked = []int{}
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
	if d.Rank != nil {
		if msg := d.Rank.check(len(d.Items)); msg != "" {
			return bad("rank", msg)
		}
	}
	return nil
}

// check returns what is wrong with a ranking of n pictures ("" when nothing).
func (r Ranking) check(n int) string {
	if len(r.Prior) != n {
		return "The ranking doesn't match the pictures"
	}
	unique := func(xs []int) bool {
		seen := make(map[int]bool, len(xs))
		for _, x := range xs {
			if x < 0 || x >= n || seen[x] {
				return false
			}
			seen[x] = true
		}
		return true
	}
	if !unique(r.Order) || !unique(r.Ranked) {
		return "The ranking points at a missing picture"
	}
	inOrder := make(map[int]bool, len(r.Order))
	for _, i := range r.Order {
		inOrder[i] = true
	}
	for _, i := range r.Ranked {
		if !inOrder[i] {
			return "The ranking holds a picture it never asked about"
		}
	}
	if len(r.Answers) > MaxAnswers || strings.Trim(r.Answers, "bws") != "" {
		return "The ranking's answers can't be read"
	}
	if r.Exact < 0 || r.Exact > n {
		return "The ranking's exact part is out of range"
	}
	for _, p := range r.Prior {
		if p < 0 || p > 10000 {
			return "The ranking's first guesses are out of range"
		}
	}
	return ""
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

// PickedInOrder returns the picked items' indexes as the list and the
// sheet show them: the ranked ones best first, then the rest in input order.
func (d Doc) PickedInOrder() []int {
	picked := d.Picked()
	if d.Rank == nil || len(d.Rank.Ranked) == 0 {
		return picked
	}
	out := make([]int, 0, len(picked))
	done := make(map[int]bool, len(picked))
	for _, i := range d.Rank.Ranked {
		if i >= 0 && i < len(d.Items) && d.Items[i].State == StatePicked && !done[i] {
			out = append(out, i)
			done[i] = true
		}
	}
	for _, i := range picked {
		if !done[i] {
			out = append(out, i)
		}
	}
	return out
}
