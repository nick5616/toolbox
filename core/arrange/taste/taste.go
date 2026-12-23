// Package taste learns what gets chosen (SPEC "Taste"): a small Bayesian
// logistic regression over the planner's feature vector, one Gaussian per
// weight, updated once per choice. It is local, explainable and resettable.
// Every tool reads the same model from <support>/arrange/taste.json; nothing
// leaves the machine.
package taste

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"toolbox/core/arrange/plan"
)

// Event is something a person did with a version.
type Event string

// The events the model learns from. Shown is not a choice: it only tells the
// model what versions usually look like, so that "more than usual" means
// something.
const (
	Shown      Event = "shown"
	Walked     Event = "walked" // a fork walked into
	Passed     Event = "passed" // a fork left behind
	Kept       Event = "kept"   // a print kept
	Torn       Event = "torn"
	Bred       Event = "bred"
	DareUndone Event = "dare-undone"
	MoveSaved  Event = "move-saved"
)

// lesson is what an event says: whether it was liked, and how loudly.
var lesson = map[Event]struct{ y, w float64 }{
	Walked: {1, 1}, Passed: {0, 0.3}, Kept: {1, 1.2}, Torn: {0, 1}, Bred: {1, 1.5}, DareUndone: {0, 0.8}, MoveSaved: {1, 1},
}

const (
	priorVar = 4.0
	// Quiet is how many choices pass before taste steers at all, Full when it
	// steers with all its strength ("about 20" lies between).
	Quiet = 12
	Full  = 28
	// speak is how many choices before the model says anything about them.
	speak = 8
)

// File is the model's file name under <support>/arrange.
const File = "taste.json"

type model struct {
	Version int       `json:"version"`
	Mean    []float64 `json:"mean"` // of each weight
	Var     []float64 `json:"var"`
	Choices int       `json:"choices"`
	Paused  bool      `json:"paused"`
	// Usual is the mean of the features of what was shown.
	Usual []float64 `json:"usual"`
	Seen  int       `json:"seen"`
}

func fresh() model {
	n := plan.NumFeatures
	m := model{Version: 1, Mean: make([]float64, n), Var: make([]float64, n), Usual: make([]float64, n)}
	for i := range n {
		m.Var[i], m.Usual[i] = priorVar, 0.5
	}
	return m
}

// pad grows a stored model when features have been added since.
func (m *model) pad() {
	f := fresh()
	m.Mean = append(m.Mean, f.Mean[min(len(m.Mean), plan.NumFeatures):]...)[:plan.NumFeatures]
	m.Var = append(m.Var, f.Var[min(len(m.Var), plan.NumFeatures):]...)[:plan.NumFeatures]
	m.Usual = append(m.Usual, f.Usual[min(len(m.Usual), plan.NumFeatures):]...)[:plan.NumFeatures]
}

// Store is the one model of this machine.
type Store struct {
	mu   sync.Mutex
	path string
	m    model
}

var (
	sharedMu sync.Mutex
	shared   = map[string]*Store{}
)

// Shared returns the model kept in dir (<support>/arrange), one per path, so
// that every tool teaches and reads the same one.
func Shared(dir string) *Store {
	path := filepath.Join(dir, File)
	sharedMu.Lock()
	defer sharedMu.Unlock()
	if s := shared[path]; s != nil {
		return s
	}
	s := Open(path)
	shared[path] = s
	return s
}

// Open reads a model. A missing or damaged file is a fresh one.
func Open(path string) *Store {
	s := &Store{path: path, m: fresh()}
	b, err := os.ReadFile(path)
	if err != nil {
		// missing or unreadable: learn again rather than fail the tool
		return s
	}
	var m model
	if json.Unmarshal(b, &m) == nil && m.Version == 1 {
		m.pad()
		s.m = m
	}
	return s
}

func (s *Store) save() error {
	if s.path == "" {
		return nil
	}
	b, err := json.MarshalIndent(s.m, "", " ")
	if err != nil {
		return fmt.Errorf("taste: %w", err)
	}
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return fmt.Errorf("taste: %w", err)
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return fmt.Errorf("taste: %w", err)
	}
	if err := os.Rename(tmp, s.path); err != nil {
		return fmt.Errorf("taste: %w", err)
	}
	return nil
}

func sigmoid(z float64) float64 { return 1 / (1 + math.Exp(-z)) }

// Record learns from one event on a version's features. A paused model learns
// nothing. A vector of the wrong length is ignored.
func (s *Store) Record(e Event, features []float64) error {
	if len(features) != plan.NumFeatures {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.m.Paused {
		return nil
	}
	if e == Shown {
		s.m.Seen++
		k := 1 / float64(min(s.m.Seen, 200))
		for i, f := range features {
			s.m.Usual[i] += (f - s.m.Usual[i]) * k
		}
		return s.save()
	}
	l, ok := lesson[e]
	if !ok {
		return nil
	}
	x := make([]float64, len(features))
	z := 0.0
	for i, f := range features {
		x[i] = f - s.m.Usual[i]
		z += s.m.Mean[i] * x[i]
	}
	p := sigmoid(z)
	for i := range x {
		h := l.w * p * (1 - p) * x[i] * x[i]
		s.m.Var[i] = 1 / (1/s.m.Var[i] + h)
		s.m.Mean[i] += s.m.Var[i] * l.w * (l.y - p) * x[i]
	}
	s.m.Choices++
	return s.save()
}

// strength is how much taste steers after n choices, 0..1.
func strength(n int) float64 {
	return math.Max(0, math.Min(1, float64(n-Quiet)/float64(Full-Quiet)))
}

type snapshot struct {
	mean, usual []float64
	k           float64
}

// Weight implements plan.Taste: above 1 for versions to show more of.
func (t snapshot) Weight(f []float64) float64 {
	z := 0.0
	for i := range min(len(f), len(t.mean)) {
		z += t.mean[i] * (f[i] - t.usual[i])
	}
	return math.Exp(t.k * math.Max(-1.5, math.Min(1.5, z)))
}

// Taste is the model as the planner reads it, frozen at this moment. It is
// neutral while paused or too young. (One choice in three is made without
// asking it at all: plan.Pick does that.)
func (s *Store) Taste() plan.Taste {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := strength(s.m.Choices)
	if s.m.Paused || k == 0 {
		return plan.Neutral{}
	}
	return snapshot{mean: slices.Clone(s.m.Mean), usual: slices.Clone(s.m.Usual), k: k}
}

// phrases say what a weight means, when it leans up and when down, in the order
// of plan.FeatureNames.
var phrases = [][2]string{
	{"with a lot playing at once", "with very little playing at once"},
	{"that swell and thin out", "that keep the same band throughout"},
	{"where something is always coming or going", "that change slowly"},
	{"with the parts in full flower", "with the parts held back"},
	{"with things both near and far", "with everything at one distance"},
	{"that end bigger than they begin", "that end quieter than they begin"},
	{"with plenty of handling: sweeps, stutters, echoes", "that are mostly left alone"},
	{"with pressed, buried or scattered sounds", "with sounds as they were made"},
	{"with deliberate gaps", "that never stop"},
	{"that play things at half or double speed", "that stay at their own speed"},
	{"where somebody is singing", "without much singing"},
	{"that run long", "that are short"},
	{"that stay near the pinned moment", "that stray from the pinned moment"},
	{"that try several tricks", "that stick to one trick"},
}

// Words says what the model has made of you, strongest first: at most three
// sentences, and none before there is enough to go on.
func (s *Store) Words() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []string{}
	if s.m.Choices < speak {
		return out
	}
	type lean struct {
		i int
		v float64
	}
	var all []lean
	for i, m := range s.m.Mean {
		// how sure: the weight against what is left of its doubt
		v := m * math.Sqrt(math.Max(0, priorVar/s.m.Var[i]-1)/priorVar)
		if i < len(phrases) && math.Abs(m) > 0.45 && math.Abs(v) > 0.12 {
			all = append(all, lean{i, v})
		}
	}
	slices.SortFunc(all, func(a, b lean) int {
		switch {
		case math.Abs(a.v) > math.Abs(b.v):
			return -1
		case math.Abs(a.v) < math.Abs(b.v):
			return 1
		}
		return a.i - b.i
	})
	for _, l := range all[:min(3, len(all))] {
		p := phrases[l.i][0]
		if l.v < 0 {
			p = phrases[l.i][1]
		}
		out = append(out, "You keep versions "+p+".")
	}
	return out
}

// State is the model as a person sees it.
type State struct {
	Words   []string `json:"words"`
	Choices int      `json:"choices"`
	// Steering is 0..1: how much it changes what is shown.
	Steering float64 `json:"steering"`
	Paused   bool    `json:"paused"`
	// Quiet is how many choices pass before it steers at all.
	Quiet int `json:"quiet"`
}

// State reads it.
func (s *Store) State() State {
	words := s.Words()
	s.mu.Lock()
	defer s.mu.Unlock()
	k := strength(s.m.Choices)
	if s.m.Paused {
		k = 0
	}
	return State{Words: words, Choices: s.m.Choices, Steering: k, Paused: s.m.Paused, Quiet: Quiet}
}

// Pause stops it learning and steering, or starts it again.
func (s *Store) Pause(on bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.m.Paused = on
	return s.save()
}

// Reset forgets everything.
func (s *Store) Reset() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	paused := s.m.Paused
	s.m = fresh()
	s.m.Paused = paused
	return s.save()
}
