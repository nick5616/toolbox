package picks

import (
	"fmt"
	"strconv"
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
	// Known holds orders of these pictures that earlier sessions' rankings
	// settled (item indexes, best first), carried in when the session was
	// made. A new ranking starts from them, so it never asks them again.
	Known [][]int `json:"known,omitempty"`
	// Elim is the latest elimination (nil = never started); see
	// docs/specs/picks-elimination.md.
	Elim *Elimination `json:"elim,omitempty"`
	// Order is "your order": every picture, best first, as the user arranged
	// it by moving pictures (empty = not arranged yet: the ranking's order,
	// then shooting order). Normalize repairs it into a permutation of the
	// items. Exports list picks in it. See docs/specs/picks-free.md.
	Order []int `json:"order,omitempty"`
	// Labels are the session's own labels (Favorite, LabelFav, is built in
	// and never listed here).
	Labels []Label `json:"labels,omitempty"`
	// Funnel is the three-round funnel, "Rounds" in the UI (nil = never
	// started); SPEC Phase 27, docs/specs/phase-27.md once archived.
	Funnel *Funnel `json:"funnel,omitempty"`
}

// Label is a label the user made to mark pictures with ("For the album").
type Label struct {
	ID    string `json:"id"`    // [a-z0-9-]{1,24}, never LabelFav
	Name  string `json:"name"`  // 1..MaxLabelName runes
	Color string `json:"color"` // one of LabelColors
}

// LabelFav is the built-in Favorite label (a heart).
const LabelFav = "fav"

// LabelColors are the colours a label can have (the UI maps them to tokens).
var LabelColors = []string{"red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "gray"}

// Elimination is an elimination of the session's pictures: every setup is a
// cohort halved set round by set round down to its share, then the sets merge
// into bigger cohorts that cut less each round, until a final lets Target
// through. It is a log of judged heats; the UI derives the schedule by
// replaying it (frontend/src/tools/picks/elim.ts), so Undo drops the last
// entry. Go only checks it.
type Elimination struct {
	Version int `json:"version"` // ElimVersion
	// Groups are the cohorts at start (item indexes, shooting order): one per
	// setup, then the ungrouped pictures.
	Groups [][]int `json:"groups"`
	// Setups is the Doc.Setups index of each group (-1 = ungrouped).
	Setups []int `json:"setups"`
	// Target is how many go through at the end (1..total).
	Target int `json:"target"`
	// HeatSize is the most cards a heat shows (MinHeat..MaxHeat).
	HeatSize int `json:"heatSize"`
	// Entries are the judged heats and jumps, oldest first.
	Entries []ElimEntry `json:"entries"`
	Started int64       `json:"started"`
	// Done is when the final was judged (Unix ms; 0 = still going).
	Done int64 `json:"done"`
}

// ElimKind is what an elimination entry is.
type ElimKind string

const (
	ElimHeatKind ElimKind = "heat"    // a judged heat
	ElimToMerge  ElimKind = "toMerge" // "Skip to merging": every set counts as down to its share
	ElimToFinal  ElimKind = "toFinal" // "Go to the final": the next round is the final
)

// ElimEntry is one judged heat (the pictures shown and the ones that went
// out) or a jump (no cards).
type ElimEntry struct {
	Kind  ElimKind `json:"kind"`
	Cards []int    `json:"cards"`
	Out   []int    `json:"out"`
	At    int64    `json:"at"`
}

// Ranking is a ranking of the session's pictures built by asking the user
// "This or this?". Version 2 ranks in two stages: first every setup on its
// own (each picture of Groups[g] is placed into InGroup[g] by a search that
// starts where similar pictures ended up), then the setups' rankings are
// merged into Ranked (each picture searched for below the one its setup
// ranked above it). The UI runs the search (frontend/src/tools/picks/rank.ts);
// Answers replays it exactly, so Undo is "drop the last letter". Go only
// checks it and reads Ranked/InGroup (export order, carrying it on).
type Ranking struct {
	// Version is RankVersion. A version 1 ranking is one list (Order,
	// Ranked, Exact over all pictures, no Groups); the UI starts a new one
	// from what it settled. Versions 2 and 3 have the same shape (3 only
	// reads known orders below an exact top differently); a version 2
	// ranking with an exact top also starts afresh.
	Version int `json:"version"`
	// Order is every picture in the order it joins the ranking (fixed at
	// start): Groups one after another, each the likely best first.
	Order []int `json:"order"`
	// Prior is the first guess per picture (by item index, 0..10000), fixed at start.
	Prior []int `json:"prior"`
	// Answers holds one token per answer, oldest first: "b" the picture being
	// placed is better, "w" worse, "s" about the same; a round of k pictures
	// is "<" + k digits + ">", the shown pictures (in the round's own order)
	// best first.
	Answers string `json:"answers"`
	// Exact is how many top places of each setup get an exact order (0 =
	// every place; version 1: of the one list). A picture that doesn't make
	// its setup's top Exact goes below it after one question, in the order it
	// came, and only each setup's top Exact meet the other setups.
	Exact int `json:"exact"`
	// Ranked is the ranking across setups so far, best first (item indexes).
	Ranked []int `json:"ranked"`
	// Started is when the ranking began (Unix ms).
	Started int64 `json:"started"`
	// Groups are the setups at start (item indexes in the order they join).
	Groups [][]int `json:"groups"`
	// InGroup is each setup's ranking so far, best first.
	InGroup [][]int `json:"inGroup"`
	// Known is what the ranking started from (Doc.Known, plus what a
	// version 1 ranking of the session had settled); fixed at start.
	Known [][]int `json:"known"`
	// Pool is how many pictures a question shows (0 or 2: "This or this?";
	// 3..MaxPool: a round the user puts in order by dragging). It can change
	// at any time: each round's answer records how many it showed.
	Pool int `json:"pool,omitempty"`
}

// PipelineLink names the pipeline cell a session was made for.
type PipelineLink struct {
	RunID  string `json:"runId"`
	StepID string `json:"stepId"`
	Item   int    `json:"item"`
}

// Item is one picture of the session.
type Item struct {
	Path   string    `json:"path"`
	Camera string    `json:"camera"` // "DSC09967.ARW" from a sheet manifest, else the file name
	State  PickState `json:"state"`
	Stars  int       `json:"stars"` // 0..5
	Note   string    `json:"note"`
	Setup  int       `json:"setup"` // index into Doc.Setups (-1 = not grouped yet)
	Burst  int       `json:"burst"` // index into Doc.Bursts (-1 = not grouped yet)
	// Labels are label ids on the picture (LabelFav or a Doc.Labels id).
	Labels   []string `json:"labels,omitempty"`
	Focus    float64  `json:"focus"`    // 0..1, §4.4 (-1 = unknown)
	Exposure float64  `json:"exposure"` // 0..1, 1 = no clipping (-1 = unknown)
	Faces    []Rect   `json:"faces"`    // normalised boxes, for zoom only
	W        int      `json:"w"`        // pixel size (0 = unknown)
	H        int      `json:"h"`
	// Rot turns the picture on screen, clockwise in degrees: 0, 90, 180 or
	// 270. Only Picks' own views use it; the file is never rotated.
	Rot int `json:"rot,omitempty"`
}

// NormRot snaps a rotation to 0, 90, 180 or 270 (clockwise degrees).
func NormRot(r int) int {
	r = ((r % 360) + 360) % 360
	return (r + 45) / 90 * 90 % 360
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
	RankVersion   = 3
	// MaxAnswers bounds a ranking's answers (5,000 pictures need about 60,000).
	MaxAnswers = 200000
	// MaxPool is the most pictures a ranking round shows.
	MaxPool = 24
	// MaxKnown bounds the pictures named across a session's known orders.
	MaxKnown = 100000
	// ElimVersion is the elimination format.
	ElimVersion = 1
	// MinHeat and MaxHeat bound how many cards an elimination heat shows.
	MinHeat = 6
	MaxHeat = 48
	// MaxElimEntries bounds an elimination's log.
	MaxElimEntries = 20000
	// MaxLabels bounds a session's own labels; MaxLabelName a label's name.
	MaxLabels    = 9
	MaxLabelName = 32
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
		d.Items[i].Rot = NormRot(d.Items[i].Rot)
	}
	d.normalizeOrder()
	d.normalizeLabels()
	if d.Funnel != nil {
		d.Funnel.Cap4 = d.Target // the final's cap follows the session's target
		d.Funnel.normalize(len(d.Items))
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
		for _, p := range []*[][]int{&r.Groups, &r.InGroup, &r.Known} {
			if *p == nil {
				*p = [][]int{}
			}
			for i := range *p {
				if (*p)[i] == nil {
					(*p)[i] = []int{}
				}
			}
		}
	}
	if e := d.Elim; e != nil {
		if e.Groups == nil {
			e.Groups = [][]int{}
		}
		for i := range e.Groups {
			if e.Groups[i] == nil {
				e.Groups[i] = []int{}
			}
		}
		if e.Setups == nil {
			e.Setups = []int{}
		}
		if e.Entries == nil {
			e.Entries = []ElimEntry{}
		}
		for i := range e.Entries {
			if e.Entries[i].Cards == nil {
				e.Entries[i].Cards = []int{}
			}
			if e.Entries[i].Out == nil {
				e.Entries[i].Out = []int{}
			}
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

// normalizeOrder makes Order a permutation of the items: it drops indexes out
// of range and repeats, then appends the missing pictures in shooting order.
// An empty Order stays empty (not arranged yet).
func (d *Doc) normalizeOrder() {
	if len(d.Order) == 0 {
		d.Order = nil
		return
	}
	seen := make([]bool, len(d.Items))
	out := make([]int, 0, len(d.Items))
	for _, i := range d.Order {
		if i >= 0 && i < len(d.Items) && !seen[i] {
			seen[i] = true
			out = append(out, i)
		}
	}
	for i := range d.Items {
		if !seen[i] {
			out = append(out, i)
		}
	}
	d.Order = out
}

// normalizeLabels drops label ids no label has (and repeats) from the pictures.
func (d *Doc) normalizeLabels() {
	known := map[string]bool{LabelFav: true}
	for _, l := range d.Labels {
		known[l.ID] = true
	}
	for i := range d.Items {
		ls := d.Items[i].Labels
		if len(ls) == 0 {
			d.Items[i].Labels = nil
			continue
		}
		seen := map[string]bool{}
		out := ls[:0:0]
		for _, id := range ls {
			if known[id] && !seen[id] {
				seen[id] = true
				out = append(out, id)
			}
		}
		if len(out) == 0 {
			out = nil
		}
		d.Items[i].Labels = out
	}
}

// HasLabel says whether picture i carries label id.
func (d Doc) HasLabel(i int, id string) bool {
	if i < 0 || i >= len(d.Items) {
		return false
	}
	for _, l := range d.Items[i].Labels {
		if l == id {
			return true
		}
	}
	return false
}

// LabelNames are the names of picture i's labels ("Favorite" first).
func (d Doc) LabelNames(i int) []string {
	if i < 0 || i >= len(d.Items) {
		return nil
	}
	names := map[string]string{LabelFav: "Favorite"}
	for _, l := range d.Labels {
		names[l.ID] = l.Name
	}
	var out []string
	if d.HasLabel(i, LabelFav) {
		out = append(out, "Favorite")
	}
	for _, id := range d.Items[i].Labels {
		if id != LabelFav && names[id] != "" {
			out = append(out, names[id])
		}
	}
	return out
}

// checkLabels returns what is wrong with a session's own labels ("" when nothing).
func checkLabels(ls []Label) string {
	if len(ls) > MaxLabels {
		return fmt.Sprintf("A session has up to %d labels of its own", MaxLabels)
	}
	ids := map[string]bool{}
	for _, l := range ls {
		if l.ID == LabelFav || !validLabelID(l.ID) || ids[l.ID] {
			return "A label has a bad id"
		}
		ids[l.ID] = true
		n := len([]rune(strings.TrimSpace(l.Name)))
		if n == 0 || n > MaxLabelName {
			return fmt.Sprintf("A label's name must be 1 to %d characters", MaxLabelName)
		}
		ok := false
		for _, c := range LabelColors {
			ok = ok || c == l.Color
		}
		if !ok {
			return fmt.Sprintf("The label %q has an unknown colour", l.Name)
		}
	}
	return ""
}

func validLabelID(id string) bool {
	if len(id) == 0 || len(id) > 24 {
		return false
	}
	for _, r := range id {
		if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-') {
			return false
		}
	}
	return true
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
	if msg := checkKnown(d.Known, len(d.Items)); msg != "" {
		return bad("known", msg)
	}
	if d.Elim != nil {
		if msg := d.Elim.check(len(d.Items), len(d.Setups)); msg != "" {
			return bad("elim", msg)
		}
	}
	if len(d.Order) > 0 && !isPermutation(d.Order, len(d.Items)) {
		return bad("order", "Your order doesn't hold every picture once")
	}
	if msg := checkLabels(d.Labels); msg != "" {
		return bad("labels", msg)
	}
	return nil
}

func isPermutation(order []int, n int) bool {
	if len(order) != n {
		return false
	}
	seen := make([]bool, n)
	for _, i := range order {
		if i < 0 || i >= n || seen[i] {
			return false
		}
		seen[i] = true
	}
	return true
}

// check returns what is wrong with an elimination of n pictures in a session
// with setups setups ("" when nothing). It checks the log's consistency, never
// the schedule (the UI owns that).
func (e Elimination) check(n, setups int) string {
	if e.Version != ElimVersion {
		return "The elimination was made by another version"
	}
	if len(e.Setups) != len(e.Groups) {
		return "The elimination's sets don't match"
	}
	in := map[int]bool{}
	for g, grp := range e.Groups {
		if len(grp) == 0 {
			return "The elimination has an empty set"
		}
		for _, i := range grp {
			if i < 0 || i >= n || in[i] {
				return "The elimination points at a missing picture"
			}
			in[i] = true
		}
		if s := e.Setups[g]; s < -1 || s >= setups {
			return "The elimination points at a missing setup"
		}
	}
	total := len(in)
	if e.Target < 1 || e.Target > total {
		return "The elimination's number of picks is out of range"
	}
	if e.HeatSize < MinHeat || e.HeatSize > MaxHeat {
		return "The elimination's heat size is out of range"
	}
	if len(e.Entries) > MaxElimEntries {
		return "The elimination is too long"
	}
	out := map[int]bool{}
	for _, en := range e.Entries {
		switch en.Kind {
		case ElimHeatKind:
			if len(en.Cards) == 0 {
				return "An elimination heat shows no pictures"
			}
			shown := make(map[int]bool, len(en.Cards))
			for _, i := range en.Cards {
				if !in[i] || out[i] || shown[i] {
					return "An elimination heat shows a picture that isn't in it"
				}
				shown[i] = true
			}
			for _, i := range en.Out {
				if !shown[i] || out[i] {
					return "An elimination heat cuts a picture it didn't show"
				}
				out[i] = true
			}
			if len(out) >= total {
				return "The elimination left nobody"
			}
		case ElimToMerge, ElimToFinal:
			if len(en.Cards) > 0 || len(en.Out) > 0 {
				return "An elimination jump can't hold pictures"
			}
		default:
			return fmt.Sprintf("The elimination has an unknown step %q", en.Kind)
		}
	}
	if e.Done > 0 && (len(e.Entries) == 0 || e.Entries[len(e.Entries)-1].Kind != ElimHeatKind) {
		return "The elimination's final is missing"
	}
	return ""
}

// answersOK reports whether answers is a run of b/w/s letters, rounds
// ("<" + 2..MaxPool distinct base-36 characters, each with a value below the
// round's length, ">") and setup switches ("@" + 1..4 digits + ";").
func answersOK(answers string) bool {
	for i := 0; i < len(answers); i++ {
		switch answers[i] {
		case 'b', 'w', 's':
		case '<':
			end := strings.IndexByte(answers[i:], '>')
			if end < 0 {
				return false
			}
			cards := answers[i+1 : i+end]
			if len(cards) < 2 || len(cards) > MaxPool {
				return false
			}
			var seen [MaxPool]bool
			for j := 0; j < len(cards); j++ {
				v := base36(cards[j])
				if v < 0 || v >= len(cards) || seen[v] {
					return false
				}
				seen[v] = true
			}
			i += end
		case '@':
			end := strings.IndexByte(answers[i:], ';')
			if end < 0 {
				return false
			}
			digits := answers[i+1 : i+end]
			if len(digits) < 1 || len(digits) > 4 {
				return false
			}
			for j := 0; j < len(digits); j++ {
				if digits[j] < '0' || digits[j] > '9' {
					return false
				}
			}
			i += end
		default:
			return false
		}
	}
	return true
}

// maxSwitch is the largest setup a "@<g>;" token of (valid) answers names, or -1.
func maxSwitch(answers string) int {
	top := -1
	for i := 0; i < len(answers); i++ {
		switch answers[i] {
		case '<':
			if end := strings.IndexByte(answers[i:], '>'); end > 0 {
				i += end
			}
		case '@':
			end := strings.IndexByte(answers[i:], ';')
			if end < 0 {
				return top
			}
			if g, err := strconv.Atoi(answers[i+1 : i+end]); err == nil && g > top {
				top = g
			}
			i += end
		}
	}
	return top
}

// base36 is the value of a round token character (0-9, then a-z), or -1.
func base36(c byte) int {
	switch {
	case c >= '0' && c <= '9':
		return int(c - '0')
	case c >= 'a' && c <= 'z':
		return int(c-'a') + 10
	}
	return -1
}

// checkKnown returns what is wrong with known orders of n pictures.
func checkKnown(known [][]int, n int) string {
	total := 0
	for _, c := range known {
		total += len(c)
		if len(c) < 2 || !uniqueIn(c, n) {
			return "An earlier ranking points at a missing picture"
		}
	}
	if total > MaxKnown {
		return "The earlier rankings are too big"
	}
	return ""
}

// uniqueIn reports whether xs holds item indexes below n, each once.
func uniqueIn(xs []int, n int) bool {
	seen := make(map[int]bool, len(xs))
	for _, x := range xs {
		if x < 0 || x >= n || seen[x] {
			return false
		}
		seen[x] = true
	}
	return true
}

// check returns what is wrong with a ranking of n pictures ("" when nothing).
func (r Ranking) check(n int) string {
	if len(r.Prior) != n {
		return "The ranking doesn't match the pictures"
	}
	if !uniqueIn(r.Order, n) || !uniqueIn(r.Ranked, n) {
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
	if len(r.Answers) > MaxAnswers || !answersOK(r.Answers) {
		return "The ranking's answers can't be read"
	}
	if r.Pool != 0 && (r.Pool < 2 || r.Pool > MaxPool) {
		return "The ranking's round size is out of range"
	}
	if r.Exact < 0 || r.Exact > n {
		return "The ranking's exact part is out of range"
	}
	for _, p := range r.Prior {
		if p < 0 || p > 10000 {
			return "The ranking's first guesses are out of range"
		}
	}
	if len(r.Groups) > 0 {
		var flat []int
		for _, g := range r.Groups {
			flat = append(flat, g...)
		}
		if len(flat) != len(r.Order) || !uniqueIn(flat, n) {
			return "The ranking's setups don't match the pictures"
		}
		for _, i := range flat {
			if !inOrder[i] {
				return "The ranking's setups don't match the pictures"
			}
		}
		if g := maxSwitch(r.Answers); g >= len(r.Groups) {
			return "The ranking's answers point at a missing setup"
		}
	}
	if len(r.InGroup) > len(r.Groups) {
		return "The ranking's setups don't match the pictures"
	}
	for g, in := range r.InGroup {
		if !uniqueIn(in, n) {
			return "The ranking points at a missing picture"
		}
		member := make(map[int]bool, len(r.Groups[g]))
		for _, i := range r.Groups[g] {
			member[i] = true
		}
		for _, i := range in {
			if !member[i] {
				return "A setup's ranking holds a picture of another setup"
			}
		}
	}
	if msg := checkKnown(r.Known, n); msg != "" {
		return msg
	}
	return ""
}

// Chains returns the orders this ranking settled, best first (item
// indexes): the ranking across setups, each setup's exact top, and every
// picture below a setup's exact top under its last exact place. Version 1:
// the one list's exact top and the pictures below it.
func (r Ranking) Chains() [][]int {
	out := [][]int{}
	add := func(c []int) {
		if len(c) >= 2 {
			out = append(out, append([]int{}, c...))
		}
	}
	list := func(xs []int) {
		k := len(xs)
		if r.Exact > 0 && r.Exact < k {
			k = r.Exact
		}
		add(xs[:k])
		if k > 0 {
			for _, y := range xs[k:] {
				add([]int{xs[k-1], y})
			}
		}
	}
	if r.Version < 2 {
		list(r.Ranked)
		return out
	}
	add(r.Ranked)
	for _, in := range r.InGroup {
		list(in)
	}
	return out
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
// sheet show them: in your order (Doc.Order) when you arranged one; else the
// ones ranked across setups best first, then those
// ranked only in their setup (setup by setup, best first), then the rest in
// input order.
func (d Doc) PickedInOrder() []int {
	picked := d.Picked()
	if len(d.Order) > 0 {
		out := make([]int, 0, len(picked))
		seen := make(map[int]bool, len(picked))
		for _, i := range d.Order {
			if i >= 0 && i < len(d.Items) && d.Items[i].State == StatePicked && !seen[i] {
				out = append(out, i)
				seen[i] = true
			}
		}
		for _, i := range picked {
			if !seen[i] {
				out = append(out, i)
			}
		}
		return out
	}
	if d.Rank == nil {
		return picked
	}
	out := make([]int, 0, len(picked))
	done := make(map[int]bool, len(picked))
	lists := append([][]int{d.Rank.Ranked}, d.Rank.InGroup...)
	for _, list := range lists {
		for _, i := range list {
			if i >= 0 && i < len(d.Items) && d.Items[i].State == StatePicked && !done[i] {
				out = append(out, i)
				done[i] = true
			}
		}
	}
	for _, i := range picked {
		if !done[i] {
			out = append(out, i)
		}
	}
	return out
}
