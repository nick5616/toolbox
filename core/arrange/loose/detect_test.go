package loose

import (
	"math"
	"math/rand/v2"
	"path/filepath"
	"testing"
)

const rate = 44100

func hit(x []float32, at int, hz, decay float64, noise bool) {
	r := rand.New(rand.NewPCG(uint64(at), 1))
	for i := 0; i < rate/3 && at+i < len(x); i++ {
		v := math.Sin(2 * math.Pi * hz * float64(i) / rate)
		if noise {
			v = r.Float64()*2 - 1
		}
		x[at+i] += float32(0.7 * v * math.Exp(-float64(i)/rate/decay))
	}
}

func TestDrumsStartOnTheirAttack(t *testing.T) {
	x := make([]float32, rate*4)
	want := []int{rate / 2, rate, rate * 2}
	hit(x, want[0], 55, 0.08, false)
	hit(x, want[1], 0, 0.02, true)
	hit(x, want[2], 55, 0.08, false) // the same kick again
	got := Pick(Find(x, rate, Drums, Heard{}), rate, false, nil, nil)
	kicks := 0
	for _, c := range got {
		near := false
		for _, w := range want {
			near = near || abs(c.From-w) <= rate/1000
		}
		if !near {
			t.Errorf("%s starts at %d, not on an attack", c.Kind, c.From)
		}
		if c.Kind == Kick {
			kicks++
		}
	}
	if kicks != 1 {
		t.Errorf("want the kick once, got %d in %+v", kicks, len(got))
	}
}

func TestSilenceGivesNothing(t *testing.T) {
	for _, role := range []string{Drums, Low, Music, Vocals, Mix} {
		if got := Find(make([]float32, rate*3), rate, role, Heard{}); len(got) != 0 {
			t.Errorf("%s: %d cuts out of silence", role, len(got))
		}
	}
}

func TestBassCarriesItsNote(t *testing.T) {
	x := make([]float32, rate*3)
	hit(x, rate/2, 55, 0.5, false)
	got := Find(x, rate, Low, Heard{})
	if len(got) == 0 || got[0].Note != "A1" {
		t.Fatalf("want A1, got %+v", got)
	}
}

func TestSaveAndThrowOutStaysOut(t *testing.T) {
	x := make([]float32, rate*2)
	hit(x, rate/2, 55, 0.08, false)
	a := Audio{Rate: rate, Channels: 1, Data: x}
	cuts := Pick(Find(x, rate, Drums, Heard{}), rate, false, nil, nil)
	dir := t.TempDir()
	sounds, err := Save(dir, "A / song", a, cuts)
	if err != nil || len(sounds) != 1 {
		t.Fatal(sounds, err)
	}
	if want := filepath.Join(dir, "A - song", "Kicks", "A - song kick 1.wav"); sounds[0].Path != want {
		t.Fatalf("path %q", sounds[0].Path)
	}
	st := Shared(t.TempDir())
	if err := st.Add(Set{Key: "k"}, sounds); err != nil {
		t.Fatal(err)
	}
	if err := st.ThrowOut(sounds[0].Path); err != nil {
		t.Fatal(err)
	}
	set, _ := st.Get("k")
	if len(set.Sounds) != 0 || len(set.Gone) != 1 {
		t.Fatalf("%+v", set)
	}
	gone := [][]float64{set.Gone[0].Print}
	if again := Pick(cuts, rate, false, gone, []float64{set.Gone[0].Sec}); len(again) != 0 {
		t.Fatal("a thrown out sound came back")
	}
}
