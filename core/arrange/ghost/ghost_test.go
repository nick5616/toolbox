package ghost

import (
	"encoding/json"
	"math"
	"strings"
	"testing"

	"toolbox/core/arrange"
)

// stem plays in the given 8-bar sections.
func stem(sections string, level float32) *arrange.Track {
	t := &arrange.Track{Grid: arrange.Grid{BPM: 120}, Loudness: -14}
	for _, s := range sections {
		for range 8 {
			e := float32(0)
			if s == 'x' {
				e = level
			}
			t.Energy = append(t.Energy, e)
		}
	}
	return t
}

func song(t *testing.T) Ghost {
	g, err := Make("band", []*arrange.Track{stem("xxxx.xxx", 0.9), stem(".xxx.xxx", 0.9), stem("..xx.xxx", 0.9)})
	if err != nil {
		t.Fatal(err)
	}
	return g
}

func TestMakeFromStems(t *testing.T) {
	g := song(t)
	var bars []float64
	for _, x := range g.Turns {
		bars = append(bars, x.Bar)
	}
	if g.Bars != 64 || len(bars) != 4 || bars[0] != 8 || bars[1] != 16 || bars[2] != 32 || bars[3] != 40 {
		t.Fatalf("turns %v", bars)
	}
	if g.Longest() != 24 || g.Full[0] > 0.4 || g.Full[20] < 0.99 {
		t.Fatalf("longest %v, full %v %v", g.Longest(), g.Full[0], g.Full[20])
	}
	if _, err := Make("nothing", []*arrange.Track{{Silent: true}}); err == nil {
		t.Fatal("silence made a ghost")
	}
	b, _ := json.Marshal(g)
	if strings.Contains(string(b), "path") {
		t.Fatal("a ghost points at no file")
	}
}

func TestLeanAndBetray(t *testing.T) {
	g := song(t)
	p := Lean(g, 0, false)
	if p[len(p)-1].Bar != 64 {
		t.Fatalf("ends at %v", p[len(p)-1].Bar)
	}
	if s := Lean(g, 128, true); s[len(s)-1].Bar != 128 {
		t.Fatalf("stretched ends at %v", s[len(s)-1].Bar)
	}
	if s := Lean(g, 32, false); s[len(s)-1].Bar != 32 {
		t.Fatalf("cut ends at %v", s[len(s)-1].Bar)
	}
	b := Betrayed(g, 32)
	for i := range 32 {
		if b.Energy[i] != g.Energy[i] {
			t.Fatal("changed before the betrayal")
		}
	}
	for _, x := range b.Turns {
		if x.Bar > 32 && g.turnsAt(int(x.Bar)) {
			t.Errorf("still turns at %v", x.Bar)
		}
	}
	// The song held 40..64: now it turns there. It was quiet at 32: now it isn't.
	n := 0
	for _, x := range b.Turns {
		if x.Bar > 40 {
			n++
		}
	}
	if n == 0 || b.Energy[33] <= g.Energy[33] {
		t.Fatalf("turns %v, at 33: %v then %v", b.Turns, g.Energy[33], b.Energy[33])
	}
	if math.Abs(float64(g.Energy[1]-b.Energy[1])) > 1e-9 {
		t.Fatal("head changed")
	}
}

func TestSeveralDisagree(t *testing.T) {
	flat, err := Make("flat one", []*arrange.Track{stem("xxxxxxxxxxxx", 0.9)})
	if err != nil {
		t.Fatal(err)
	}
	s := Compare([]Ghost{song(t), flat})
	if len(s.Songs) != 2 || len(s.Lines) < 3 {
		t.Fatalf("%+v", s)
	}
	for _, p := range Lean(flat, 0, false) {
		if math.Abs(p.Height-0.7) > 0.05 {
			t.Fatalf("a flat song leans at %v", p.Height)
		}
	}
	t.Log(strings.Join(s.Lines, " "))
}
