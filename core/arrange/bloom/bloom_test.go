package bloom

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/sidecar"
)

type engine struct {
	calls int
	fail  bool
}

func (e *engine) Call(_ context.Context, method string, params any, _ func(sidecar.Event)) (json.RawMessage, error) {
	e.calls++
	if e.fail {
		return nil, context.Canceled
	}
	b, _ := json.Marshal(params)
	var p struct {
		Input, OutputDir string
		Seed             int64
	}
	if err := json.Unmarshal(b, &p); err != nil {
		return nil, err
	}
	man := Set{Version: Version, SampleRate: 44100, Frames: 100, Seed: p.Seed, Stages: map[arrange.Stage][]Take{arrange.StageSeed: {{File: "seed-0.wav"}}}}
	mb, _ := json.Marshal(man)
	_ = os.WriteFile(filepath.Join(p.OutputDir, "seed-0.wav"), []byte("x"), 0o644)
	return mb, os.WriteFile(filepath.Join(p.OutputDir, "manifest.json"), mb, 0o644)
}

func TestGrowCachesByOptions(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "a.wav")
	if err := os.WriteFile(src, []byte("audio"), 0o644); err != nil {
		t.Fatal(err)
	}
	cache := filepath.Join(dir, "cache")
	e := &engine{}
	if s, err := Load(cache, src); err != nil || s != nil {
		t.Fatalf("nothing cached yet: %v %v", s, err)
	}
	for i := 0; i < 2; i++ {
		s, err := Grow(context.Background(), e, cache, "", src, Options{BPM: 120, Seed: 3}, nil)
		if err != nil {
			t.Fatal(err)
		}
		if got := s.Takes(arrange.StageSeed); len(got) != 1 || !filepath.IsAbs(got[0].File) {
			t.Fatalf("takes: %+v", got)
		}
	}
	if e.calls != 1 {
		t.Fatalf("grown %d times, want 1", e.calls)
	}
	e.fail = true
	if _, err := Grow(context.Background(), e, cache, "", src, Options{BPM: 130}, nil); err == nil {
		t.Fatal("want the engine's error")
	}
	// The old stages survive a failed run.
	if s, err := Load(cache, src); err != nil || s == nil || s.Seed != 3 {
		t.Fatalf("lost the cache: %+v %v", s, err)
	}
	left, _ := filepath.Glob(filepath.Join(cache, "*", "bloom-*"))
	if len(left) != 0 {
		t.Fatalf("temporary folders left: %v", left)
	}
}
