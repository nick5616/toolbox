package taste

import (
	"math/rand/v2"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core/arrange/plan"
)

func vec(r *rand.Rand, silence float64) []float64 {
	f := make([]float64, plan.NumFeatures)
	for i := range f {
		f[i] = r.Float64()
	}
	f[8] = silence
	return f
}

// Someone who keeps the versions with gaps and tears the others.
func teach(s *Store, n int) {
	r := rand.New(rand.NewPCG(1, 2))
	for range n {
		s.Record(Shown, vec(r, r.Float64()))
		s.Record(Kept, vec(r, 0.8+0.2*r.Float64()))
		s.Record(Torn, vec(r, 0.2*r.Float64()))
	}
}

func TestTasteStartsQuietThenSteersAndSaysWhy(t *testing.T) {
	path := filepath.Join(t.TempDir(), File)
	s := Open(path)
	teach(s, 3)
	if _, ok := s.Taste().(plan.Neutral); !ok {
		t.Fatal("six choices are too few to steer")
	}
	if w := s.Words(); len(w) != 0 {
		t.Fatalf("too young to speak: %v", w)
	}
	teach(s, 20)
	r := rand.New(rand.NewPCG(9, 9))
	gaps, none := 0.0, 0.0
	tt := s.Taste()
	for range 200 {
		gaps += tt.Weight(vec(r, 0.9))
		none += tt.Weight(vec(r, 0.05))
	}
	if gaps < none*1.5 {
		t.Fatalf("gaps %.0f, none %.0f", gaps, none)
	}
	if w := s.Words(); len(w) == 0 || !strings.Contains(strings.Join(w, " "), "deliberate gaps") {
		t.Fatalf("words: %v", w)
	}
	// stored, and read back the same
	if got := Open(path).State(); got.Choices != s.State().Choices || len(got.Words) != len(s.Words()) {
		t.Fatalf("reloaded %+v", got)
	}
}

func TestPauseAndReset(t *testing.T) {
	s := Open(filepath.Join(t.TempDir(), File))
	teach(s, 20)
	before := s.State().Choices
	if err := s.Pause(true); err != nil {
		t.Fatal(err)
	}
	teach(s, 5)
	if s.State().Choices != before {
		t.Fatal("a paused model learned")
	}
	if _, ok := s.Taste().(plan.Neutral); !ok {
		t.Fatal("a paused model steered")
	}
	if err := s.Pause(false); err != nil {
		t.Fatal(err)
	}
	if err := s.Reset(); err != nil {
		t.Fatal(err)
	}
	if st := s.State(); st.Choices != 0 || len(st.Words) != 0 {
		t.Fatalf("after reset: %+v", st)
	}
}

func TestSharedIsOne(t *testing.T) {
	d := t.TempDir()
	if Shared(d) != Shared(d) {
		t.Fatal("two models")
	}
}

func TestPhraseForEveryFeature(t *testing.T) {
	if len(phrases) != plan.NumFeatures {
		t.Fatalf("%d phrases, %d features", len(phrases), plan.NumFeatures)
	}
}
