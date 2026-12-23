package overprint

import (
	"context"
	"math"
	"path/filepath"
	"testing"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export/mixfake"
	"toolbox/core/arrange/export/wav"
	"toolbox/modules/arrangework"
)

func TestExportingOneLaneWritesAWavWithSound(t *testing.T) {
	dir := t.TempDir()
	const rate = 44100
	tone := func(name string, hz float64) string {
		x := make([]float64, rate*16)
		for i := range x {
			x[i] = 0.3 * math.Sin(2*math.Pi*hz*float64(i)/rate)
		}
		p := filepath.Join(dir, name)
		if err := wav.Write(p, rate, wav.Float32, x, x); err != nil {
			t.Fatal(err)
		}
		return p
	}
	doc := NewDocument()
	doc.Groups = []SongGroup{{ID: "g", Name: "Tune", Grid: arrange.Grid{BPM: 120, Steady: true}, Tracks: []Track{
		{ID: "b", Path: tone("Tune - Bass.wav", 55), Role: arrange.RoleBass},
		{ID: "d", Path: tone("Tune - Drums.wav", 900), Role: arrange.RoleDrums},
	}}}
	doc.Prints = []Print{{ID: "p", BPM: 120, Bars: 8, Blocks: []arrange.Block{{ID: "x", Source: "b", Bars: 8}, {ID: "y", Source: "d", Bars: 8}}}}
	host := &mixfake.Host{}
	m := &Module{cfg: Config{Host: host, Work: arrangework.New(arrangework.Config{CacheDir: filepath.Join(dir, "cache")})}}
	var out []string
	job := core.NewJobContext(core.JobContext{OutputDir: filepath.Join(dir, "lib"), TempDir: dir}, core.JobHooks{
		OutputFrom: func(path string, _ []string) (core.Output, error) { out = append(out, path); return core.Output{}, nil },
	})
	if err := m.runLanes(context.Background(), job, Options{Doc: &doc, Print: "p", Lanes: []string{"b"}}); err != nil {
		t.Fatal(err)
	}
	if len(out) != 1 || filepath.Base(out[0]) != "Tune - bass 120bpm.wav" || len(host.Plans[0].Lanes) != 1 {
		t.Fatalf("wrote %v", out)
	}
	l, _, _, err := wav.ReadAll(out[0])
	if err != nil {
		t.Fatal(err)
	}
	sum := 0.0
	for _, v := range l {
		sum += v * v
	}
	if rms := math.Sqrt(sum / float64(len(l))); len(l) < rate*15 || rms < 0.1 {
		t.Fatalf("%d samples at %.3f", len(l), rms)
	}
}

func TestTheRestOfASongIsFoundBesideIt(t *testing.T) {
	dir := t.TempDir()
	for _, n := range []string{"Tune - Bass.wav", "Tune - Vocals.wav", "Other - Drums.wav", "Tune - notes.txt"} {
		writeFile(t, filepath.Join(dir, n))
	}
	doc := NewDocument()
	doc.Groups = []SongGroup{{ID: "g", Tracks: []Track{{ID: "b", Path: filepath.Join(dir, "Tune - Bass.wav")}}}}
	got := rest(doc)
	if len(got) != 1 || len(got[0].Paths) != 1 || filepath.Base(got[0].Paths[0]) != "Tune - Vocals.wav" {
		t.Fatal(got)
	}
}
