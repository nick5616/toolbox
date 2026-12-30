package overprint

import (
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/tracks"
	"toolbox/core/arrange/warp"
)

// writeSilence writes a WAV of sec seconds (a low rate keeps it small).
func writeSilence(t *testing.T, path string, sec float64) {
	t.Helper()
	n := int(sec * 1000)
	if err := wav.Write(path, 1000, wav.PCM24, make([]float64, n), make([]float64, n)); err != nil {
		t.Fatal(err)
	}
}

func noOrigin(string) string { return "" }

func TestMultitrackExportIsOneSong(t *testing.T) {
	dir := t.TempDir()
	want := map[string]arrange.Role{
		"Proj_2_Punchy Kick 9 (F#)": arrange.RoleDrums,
		"Proj_2_Closed Hihat 1":     arrange.RoleDrums,
		"Proj_2_Hihatloop 6":        arrange.RoleDrums,
		"Proj_2_Insert 3":           arrange.RoleMusic,
		"Proj_2_vocal_hook_Emin":    arrange.RoleLeadVocal,
		"Proj_2_01_FX_Impact":       arrange.RoleFX,
		"Proj_2_Warm_Pad_Emin":      arrange.RoleTexture,
		"Proj_2_Sub 808":            arrange.RoleBass,
		"Proj_2":                    arrange.RoleFullMix, // its master
	}
	var paths []string
	for name := range want {
		p := filepath.Join(dir, name+".wav")
		writeSilence(t, p, 40)
		paths = append(paths, p)
	}
	// a song of another length lying beside them is its own
	other := filepath.Join(dir, "Somebody Else.wav")
	writeSilence(t, other, 47)
	slices.Sort(paths)
	doc, changed, _ := AddFiles(NewDocument(), append(paths, other), noOrigin)
	if len(doc.Groups) != 2 || len(changed) != 2 {
		t.Fatalf("groups %d, changed %v", len(doc.Groups), changed)
	}
	g := doc.Groups[0]
	if g.Name != "Proj 2" || len(g.Tracks) != len(want) {
		t.Fatalf("song %q with %d tracks", g.Name, len(g.Tracks))
	}
	for _, tr := range g.Tracks {
		if r := want[baseStem(tr.Path)]; tr.Role != r {
			t.Errorf("%s: role %s, want %s", baseStem(tr.Path), tr.Role, r)
		}
	}
	if doc.Groups[1].Name != "Somebody Else" {
		t.Errorf("other song %q", doc.Groups[1].Name)
	}
	// added again, nothing changes
	again, changed, _ := AddFiles(doc, paths, noOrigin)
	if len(again.Groups) != 2 || len(changed) != 0 {
		t.Errorf("re-adding: groups %d, changed %v", len(again.Groups), changed)
	}
}

func TestNotAnExport(t *testing.T) {
	cases := map[string]struct {
		files map[string]float64
		songs int
	}{
		"an album": {map[string]float64{"Artist - One": 40, "Artist - Two": 52, "Artist - Three": 61}, 3},
		// a sample pack: as long as each other, but loops
		"loops": {map[string]float64{"Kick Loop 1": 8, "Hat Loop 1": 8, "Perc Loop 1": 8}, 3},
		// a splitter's stems say their song already, and keep their roles
		"split": {map[string]float64{"Song (Vocals)": 40, "Song (Drums)": 40, "Song (Bass)": 40, "Song (Other)": 40}, 1},
		// two files are a pair, not an export
		"two": {map[string]float64{"Take one": 40, "Take two": 40}, 2},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			var paths []string
			for f, sec := range c.files {
				p := filepath.Join(dir, f+".wav")
				writeSilence(t, p, sec)
				paths = append(paths, p)
			}
			slices.Sort(paths)
			doc, _, _ := AddFiles(NewDocument(), paths, noOrigin)
			if len(doc.Groups) != c.songs {
				t.Fatalf("%d songs, want %d", len(doc.Groups), c.songs)
			}
			if name == "split" {
				for _, tr := range doc.Groups[0].Tracks {
					if tr.Role == arrange.RoleMusic && !strings.Contains(tr.Path, "Other") {
						t.Errorf("%s read as music", baseStem(tr.Path))
					}
				}
			}
		})
	}
}

func TestTrackRole(t *testing.T) {
	for name, want := range map[string]arrange.Role{
		"Hihatloop 6":          arrange.RoleDrums,
		"amen2 170":            arrange.RoleDrums,
		"Short Fill 4 120 BPM": arrange.RoleDrums,
		"Clap 5 -10ms":         arrange.RoleDrums,
		"AB1 FX Upsweep Slow":  arrange.RoleFX,
		"Reverse Cymbal":       arrange.RoleFX,
		"Rising Pad":           arrange.RoleTexture,
		"Trap Chords":          arrange.RoleMusic,
		"Vocal Phrases 12":     arrange.RoleLeadVocal,
		"Adlibs":               arrange.RoleBackingVocal,
		"808 Glide":            arrange.RoleBass,
		"Insert 14":            arrange.RoleMusic,
		"wobble!":              arrange.RoleMusic,
		"Master":               arrange.RoleFullMix,
	} {
		if got := trackRole(name); got != want {
			t.Errorf("%q: %s, want %s", name, got, want)
		}
	}
}

// manyStems is one song exported track by track: 64 bars at 120 BPM, a thin
// intro, a verse with eight tracks, a drop with all of them, a break with
// three and a last drop. Each track plays where it is on.
func manyStems(t *testing.T) (Document, Lookup, []int) {
	t.Helper()
	const bars = 64
	on := func(i, b int) bool {
		switch {
		case b < 8: // intro: a pad and a pluck
			return i < 2
		case b < 24: // verse
			return i < 8
		case b < 40: // drop: everything
			return true
		case b < 48: // break
			return i < 3
		}
		return true
	}
	roles := []arrange.Role{arrange.RoleTexture, arrange.RoleLead, arrange.RoleMusic, arrange.RoleDrums, arrange.RoleBass, arrange.RoleDrums, arrange.RoleMusic, arrange.RoleDrums}
	for len(roles) < 19 {
		roles = append(roles, []arrange.Role{arrange.RoleDrums, arrange.RoleMusic, arrange.RoleFX, arrange.RoleDrums}[len(roles)%4])
	}
	dir := t.TempDir()
	cache := map[string]*arrange.Track{}
	g := SongGroup{ID: "g1", Name: "Many", Ink: "pink", Grid: arrange.Grid{BPM: 120, Steady: true, Confirmed: true}, Key: "C major", Bars: bars}
	count := make([]int, bars)
	for i, r := range roles {
		p := filepath.Join(dir, "track "+string(rune('a'+i))+".wav")
		tr := heard(120, r)
		tr.Energy = make([]float32, bars)
		for b := range bars {
			tr.Energy[b] = 0.02
			if on(i, b) {
				tr.Energy[b] = 0.9
				count[b]++
			}
		}
		cache[p] = tr
		g.Tracks = append(g.Tracks, Track{ID: "t" + string(rune('a'+i)), Path: p, Role: r})
	}
	voice := filepath.Join(dir, "vocal.wav")
	cache[voice] = heard(120, arrange.RoleLeadVocal)
	g.Tracks = append(g.Tracks, Track{ID: "tv", Path: voice, Role: arrange.RoleLeadVocal})
	for p := range cache {
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	doc := NewDocument()
	doc.Groups = []SongGroup{g}
	return doc, func(p string) *arrange.Track { return cache[p] }, count
}

// sounding is how many of a print's band tracks really play in each of its bars.
func sounding(doc Document, p Print, look Lookup) []float64 {
	src := map[string]*arrange.Track{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			if tr := look(t.Path); tr != nil && !isVoice(t.Role) {
				grid, f := warp.Fold(trackGrid(g, t), p.BPM)
				src[t.ID] = warp.Refold(tr, grid, f)
			}
		}
	}
	n := int(math.Ceil(p.Bars))
	out := make([]float64, n)
	for _, b := range p.Blocks {
		tr := src[b.Source]
		if tr == nil || b.Muted {
			continue
		}
		for k := int(b.Bar + 0.5); float64(k) < b.Bar+b.Bars-0.5 && k < n; k++ {
			at := b.Offset + float64(k) - b.Bar
			if b.Loop && b.LoopBars > 0 {
				at = b.Offset + math.Mod(float64(k)-b.Bar, b.LoopBars)
			}
			if tracks.EnergyAt(tr, int(math.Floor(at+0.5))) > 0.3 {
				out[k]++
			}
		}
	}
	return out
}

// A song of many tracks makes a print as full as the song, fullest in its
// choruses and drops (Nicole, 2026-12-30: "the song was super super sparse").
func TestManyStemsMakeAFullPrint(t *testing.T) {
	doc, look, count := manyStems(t)
	own := 0.0
	for _, c := range count {
		own += float64(c) / float64(len(count))
	}
	for name, r := range map[string]*Recipe{
		"plain": nil,
		"set":   {Minutes: 3, Busy: 1, Variety: 1, From: 1, To: 12},
	} {
		doc.Recipe = r
		for seed := int64(1); seed <= 4; seed++ {
			p, err := Pull(doc, look, PrintOptions{Seed: seed})
			if err != nil {
				t.Fatal(err)
			}
			per := sounding(doc, p, look)
			mean := 0.0
			for _, v := range per {
				mean += v / float64(len(per))
			}
			if mean < 0.75*own {
				t.Errorf("%s seed %d: %.1f tracks a bar, the song has %.1f", name, seed, mean, own)
			}
			loud, calm := []float64{}, []float64{}
			for i, s := range p.Sections {
				v := 0.0
				for k := int(s.Bar); k < int(s.Bar+s.Bars) && k < len(per); k++ {
					v += per[k] / s.Bars
				}
				switch s.Color {
				case "pink":
					loud = append(loud, v)
				case "teal", "violet":
					// a record ends the way its song does: this one ends full
					if i < len(p.Sections)-1 {
						calm = append(calm, v)
					}
				}
				t.Logf("%s seed %d: %-16s %-6s %.1f", name, seed, s.Name, s.Color, v)
			}
			if len(loud) == 0 || len(calm) == 0 {
				continue
			}
			if l, c := avg(loud), avg(calm); l <= c+2 {
				t.Errorf("%s seed %d: choruses %.1f tracks a bar, calm sections %.1f", name, seed, l, c)
			}
		}
	}
}

func avg(v []float64) float64 {
	s := 0.0
	for _, x := range v {
		s += x / float64(len(v))
	}
	return s
}
