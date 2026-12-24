package als

import (
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// Against real sets, which aren't in the repo: TOOLBOX_ALS_SETS is a folder of
// .als files saved by Live 11 or 12. Every one that can be a template is
// filled, and the result is held to the shape of the set it came from.
func TestRealSetsAsTemplates(t *testing.T) {
	dir := os.Getenv("TOOLBOX_ALS_SETS")
	if dir == "" {
		t.Skip("set TOOLBOX_ALS_SETS to a folder of real sets")
	}
	files, _ := filepath.Glob(filepath.Join(dir, "*.als"))
	out := t.TempDir()
	snd := filepath.Join(out, "a.wav")
	stem(t, snd, 8, 0, 8)
	filled := 0
	for _, f := range files {
		tm, err := ReadTemplate(f)
		if err != nil {
			t.Log(filepath.Base(f), "refused:", err)
			continue
		}
		sample := Sample{File: snd, RelPath: "a.wav", Seconds: 8, Rate: 44100}
		clips := []NewClip{{Name: "one", StartBeat: 0, EndBeat: 8, FadeOut: 1}, {Name: "two", StartBeat: 8, EndBeat: 12, OffsetSec: 2, Gain: 0.5, Disabled: true}}
		p := Project{Tempo: 123, Locators: []Locator{{Beat: 8, Name: "Here"}}, Groups: []NewGroup{{Name: "Song", Color: 3}},
			Tracks: []NewTrack{
				{Name: "A", Color: 3, Sample: sample, Clips: clips, Group: 1, Volume: 0.5, Automation: []Point{{Beat: 2, V: 0.5}, {Beat: 4, V: 0.1}}},
				{Name: "B", Color: 3, Sample: sample, Clips: clips[:1], Group: 1, Muted: true},
				{Name: "C", Color: 5, Sample: sample, Clips: clips[:1]},
			}}
		path := filepath.Join(out, filepath.Base(f))
		if err := tm.Write(path, p); err != nil {
			t.Errorf("%s: %v", f, err)
			continue
		}
		filled++
		set, err := Open(path)
		if err != nil {
			t.Errorf("%s: %v", f, err)
			continue
		}
		var audio []Track
		grouped := false
		for _, tr := range set.Tracks {
			if tr.Kind == KindAudio {
				audio = append(audio, tr)
			}
			grouped = grouped || tr.Kind == KindGroup
		}
		if set.Tempo != 123 || len(audio) != 3 || len(audio[0].Clips) != 2 || audio[0].Clips[0].File != "a.wav" || audio[0].Clips[0].SampleBPM != 123 || !audio[1].Muted {
			t.Errorf("%s: read back %+v", f, set)
		}
		raw, _ := os.ReadFile(path)
		root, err := parseTree(raw)
		if err != nil {
			t.Fatal(err)
		}
		was, err := parseTree(tm.data)
		if err != nil {
			t.Fatal(err)
		}
		checkShape(t, filepath.Base(f), was, root)
		t.Log(filepath.Base(f), tm.Creator, "filled; grouped:", grouped)
	}
	if filled == 0 {
		t.Error("none of them could be filled")
	}
}

// shapeOf is an element's children by name, repeats folded.
func shapeOf(n *node) []string {
	var out []string
	for _, k := range n.kids {
		if k.name != "" {
			out = append(out, k.name)
		}
	}
	return slices.Compact(out)
}

func checkShape(t *testing.T, name string, was, now *node) {
	t.Helper()
	// the same children in the same order, for everything we copy
	same := func(what string, a, b *node) {
		if a == nil || b == nil {
			return
		}
		if x, y := shapeOf(a), shapeOf(b); !slices.Equal(x, y) {
			t.Errorf("%s: %s has %v, the real one %v", name, what, y, x)
		}
	}
	_, pr, err := parts(was)
	if err != nil {
		t.Fatal(err)
	}
	tracks := now.at("LiveSet", "Tracks")
	for _, tr := range tracks.kids {
		if tr.name != "AudioTrack" {
			continue
		}
		same("track", pr.track, tr)
		same("mixer", pr.track.at("DeviceChain", "Mixer"), tr.at("DeviceChain", "Mixer"))
		c := events(tr).child("AudioClip")
		same("clip", pr.clip, c)
		same("loop", pr.clip.child("Loop"), c.child("Loop"))
		same("sample", pr.clip.find("SampleRef").child("FileRef"), c.find("SampleRef").child("FileRef"))
		same("fades", pr.clip.child("Fades"), c.child("Fades"))
	}
	// ids: one of each, every reference answered, and the next one past them
	seen := map[string]bool{}
	top := 0
	now.walk(func(x *node) {
		if id := x.get("Id"); id != "" && pointee(x.name) {
			if seen[id] {
				t.Errorf("%s: id %s twice (%s)", name, id, x.name)
			}
			seen[id] = true
			n, _ := strconv.Atoi(id)
			top = max(top, n)
		}
	})
	now.walk(func(x *node) {
		if x.name == "PointeeId" && !seen[x.get("Value")] {
			t.Errorf("%s: nothing has id %s", name, x.get("Value"))
		}
	})
	if next, _ := strconv.Atoi(now.at("LiveSet", "NextPointeeId").get("Value")); next <= top {
		t.Errorf("%s: next pointee %d, top %d", name, next, top)
	}
	ids := map[string]bool{}
	for _, tr := range tracks.kids {
		if id := tr.get("Id"); strings.HasSuffix(tr.name, "Track") {
			if ids[id] {
				t.Errorf("%s: track id %s twice", name, id)
			}
			ids[id] = true
		}
	}
}
