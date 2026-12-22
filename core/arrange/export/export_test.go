package export

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export/mixfake"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/fixture"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/render"
)

type recorder struct {
	outputs map[string][]string
}

func (r *recorder) job(t *testing.T) *core.JobContext {
	r.outputs = map[string][]string{}
	return core.NewJobContext(core.JobContext{ID: "j", TempDir: t.TempDir()}, core.JobHooks{
		OutputFrom: func(p string, in []string) (core.Output, error) {
			if _, err := os.Stat(p); err != nil {
				return core.Output{}, err
			}
			r.outputs[p] = in
			return core.Output{Path: p}, nil
		},
	})
}

// song is a 16-bar piece at 120 BPM from the generated kit.
func song(t *testing.T) render.Input {
	t.Helper()
	dir := t.TempDir()
	kit := fixture.Kit(120, 1)
	s := arrange.Score{TempoBPM: 120, Bars: 16, Key: "D minor", Seed: 3, Finish: "clean",
		Sections: []arrange.Section{{Name: "start", Bar: 0, Bars: 8}, {Name: "after", Bar: 8, Bars: 8}}}
	add := func(id, group string, role arrange.Role, sound string, bars float64) {
		p := filepath.Join(dir, id+".wav")
		snd, ok := kit[sound]
		if !ok {
			t.Fatalf("no %s in the kit", sound)
		}
		if err := snd.Write(p); err != nil {
			t.Fatal(err)
		}
		s.Sources = append(s.Sources, arrange.Source{ID: id, Name: id, Group: group, Path: p, Role: role, Bars: bars, Grid: arrange.Grid{BPM: 120, Steady: true, Confirmed: true}})
	}
	add("drums", "a", arrange.RoleDrums, "drums", 4)
	add("bass", "a", arrange.RoleBass, "bass", 4)
	add("chords", "b", arrange.RoleMusic, "chords", 4)
	add("voice", "b", arrange.RoleLeadVocal, "voice", 4)
	add("kick", "", arrange.RoleOneShot, "kick", 0)
	// Hot on purpose: the stems have to make room.
	s.Blocks = []arrange.Block{
		{ID: "1", Source: "drums", Bar: 0, Bars: 16, Loop: true, GainDB: 6},
		{ID: "2", Source: "bass", Bar: 4, Bars: 12, Loop: true, GainDB: 6},
		{ID: "3", Source: "chords", Bar: 0, Bars: 16, Loop: true, FadeIn: 2},
		{ID: "4", Source: "voice", Bar: 8, Bars: 8, Loop: true},
		{ID: "5", Source: "kick", Bar: 15.75, Bars: 0.25},
	}
	return render.Input{Score: s}
}

func ffmpegPath(t *testing.T) string {
	p, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg")
	}
	return p
}

func decode(t *testing.T, ffmpeg, path string) (l, r []float64) {
	t.Helper()
	if filepath.Ext(path) != ".wav" {
		out := filepath.Join(t.TempDir(), "d.wav")
		if b, err := exec.Command(ffmpeg, "-v", "error", "-i", path, "-c:a", "pcm_f32le", out).CombinedOutput(); err != nil {
			t.Fatalf("%v %s", err, b)
		}
		path = out
	}
	l, r, rate, err := wav.ReadAll(path)
	if err != nil {
		t.Fatal(err)
	}
	if rate != 44100 {
		t.Fatalf("%s at %d Hz", path, rate)
	}
	return l, r
}

// worstDB is the largest difference between the sum of the stems and the mix.
func worstDB(t *testing.T, ffmpeg string, stems []string, mix string) float64 {
	ml, mr := decode(t, ffmpeg, mix)
	sl, sr := make([]float64, len(ml)), make([]float64, len(mr))
	for _, p := range stems {
		l, r := decode(t, ffmpeg, p)
		if len(l) != len(ml) {
			t.Fatalf("%s is %d frames, the mix %d", filepath.Base(p), len(l), len(ml))
		}
		for i := range l {
			sl[i] += l[i]
			sr[i] += r[i]
		}
	}
	worst := 0.0
	for i := range ml {
		worst = math.Max(worst, math.Max(math.Abs(sl[i]-ml[i]), math.Abs(sr[i]-mr[i])))
	}
	return 20 * math.Log10(worst+1e-12)
}

func byKind(res Result, kind string) []string {
	var out []string
	for _, f := range res.Files {
		if f.Kind == kind {
			out = append(out, f.Path)
		}
	}
	return out
}

func TestExportWritesEverythingAndStemsAddUp(t *testing.T) {
	ffmpeg := ffmpegPath(t)
	in := song(t)
	lib := t.TempDir()
	rec := &recorder{}
	host := &mixfake.Host{}
	opts := Options{Dir: lib, Name: `evil: beat?`, Mix: []string{"wav", "flac", "mp3"}, Stems: true, SourceStems: true, DryStems: true, MIDI: true, Sheet: true,
		GroupNames: map[string]string{"a": "Song A", "b": "Song B"}, Now: time.Date(2026, 12, 22, 0, 0, 0, 0, time.UTC)}
	res, err := Run(context.Background(), rec.job(t), in, host, ffmpeg, opts)
	if err != nil {
		t.Fatal(err)
	}
	if res.Dir != filepath.Join(lib, "evil beat 2026-12-22") {
		t.Fatal(res.Dir)
	}
	var names []string
	for _, f := range res.Files {
		rel, _ := filepath.Rel(res.Dir, f.Path)
		names = append(names, filepath.ToSlash(rel))
		if rec.outputs[f.Path] == nil {
			t.Errorf("%s has no lineage", rel)
		}
	}
	all := strings.Join(names, "\n")
	for _, want := range []string{
		"evil beat 120bpm.wav", "evil beat 120bpm.flac", "evil beat 120bpm.mp3", "evil beat 120bpm unmastered.wav", "evil beat 120bpm.mid", "evil beat 120bpm.txt", "evil beat 120bpm.json",
		"Stems/evil beat 120bpm drums.wav", "Stems/evil beat 120bpm lead vocal.wav", "Stems/By source/evil beat 120bpm Song A drums.wav",
		"Stems/By source/evil beat 120bpm Song B music.wav", "Stems/By source/evil beat 120bpm Song B lead vocal.wav", "Stems/Dry/evil beat 120bpm bass dry.wav",
	} {
		if !strings.Contains(all, want) {
			t.Errorf("missing %s in:\n%s", want, all)
		}
	}
	if res.TrimDB >= 0 {
		t.Error("this piece is hot: the stems should have made room")
	}
	mix := byKind(res, KindUnmastered)[0]
	for kind, stems := range map[string][]string{"part": byKind(res, KindStem), "source": byKind(res, KindSourceStem)} {
		db := worstDB(t, ffmpeg, stems, mix)
		t.Logf("%s stems against the unmastered mix: worst difference %.1f dBFS", kind, db)
		if db > -80 {
			t.Errorf("%s stems don't add up: %.1f dBFS", kind, db)
		}
	}
	for _, p := range byKind(res, KindMix) {
		l, r := decode(t, ffmpeg, p)
		a := floor.Audio{Rate: 44100, L: l, R: r}
		tp, lufs := floor.TruePeakDB(a), floor.LUFS(a)
		t.Logf("%s: %.2f dBTP, %.1f LUFS, %d frames", filepath.Ext(p), tp, lufs, len(l))
		if tp > -1 {
			t.Errorf("%s peaks at %.2f dBTP", p, tp)
		}
		if math.Abs(lufs-(-14)) > 1.5 {
			t.Errorf("%s is %.1f LUFS", p, lufs)
		}
	}
	// The kick on the last beat rings past bar 16: nothing is cut.
	l, _ := decode(t, ffmpeg, mix)
	if len(l) < int(31.5*44100)+17000 {
		t.Errorf("the tail was cut: %d frames", len(l))
	}
	if um, _ := decode(t, ffmpeg, byKind(res, KindMix)[0]); len(um) != len(l) {
		t.Errorf("mix %d frames, unmastered %d", len(um), len(l))
	}
	var sh Sheet
	for _, p := range byKind(res, KindSheet) {
		if filepath.Ext(p) == ".json" {
			b, _ := os.ReadFile(p)
			if err := json.Unmarshal(b, &sh); err != nil {
				t.Fatal(err)
			}
		}
	}
	if sh.TempoBPM != 120 || sh.Key != "D minor" || sh.Seed != 3 || sh.Ask || len(sh.Sections) != 2 || sh.Sections[1].From != 9 || len(sh.Sources) != 5 {
		t.Errorf("sheet %+v", sh)
	}
	if left, _ := filepath.Glob(filepath.Join(lib, ".export-*")); len(left) != 0 {
		t.Error("temporary folder left behind")
	}
	if len(host.Plans) != 2 || !host.Plans[1].Dry {
		t.Error("dry stems need a dry render")
	}

	// Again: nothing is overwritten.
	res2, err := Run(context.Background(), rec.job(t), in, host, ffmpeg, Options{Dir: lib, Name: `evil: beat?`, Stems: true, StemFormat: "flac", Now: opts.Now})
	if err != nil {
		t.Fatal(err)
	}
	if res2.Dir != res.Dir+" (2)" {
		t.Fatal(res2.Dir)
	}
	if db := worstDB(t, ffmpeg, byKind(res2, KindStem), byKind(res2, KindUnmastered)[0]); db > -80 {
		t.Errorf("FLAC stems: %.1f dBFS", db)
	}
}

func TestExportWaitsForAWindowAndFailsClean(t *testing.T) {
	ffmpeg := ffmpegPath(t)
	in := song(t)
	lib := t.TempDir()
	rec := &recorder{}
	waiting := core.ErrWaiting("Open the window", "")
	if _, err := Run(context.Background(), rec.job(t), in, &mixfake.Host{Err: waiting}, ffmpeg, Options{Dir: lib, Name: "x"}); err != waiting {
		t.Fatal(err)
	}
	in.Score.Sources[0].Path += ".gone"
	if _, err := Run(context.Background(), rec.job(t), in, &mixfake.Host{}, ffmpeg, Options{Dir: lib, Name: "x"}); err == nil || !strings.Contains(err.Error(), "moved") {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	in = song(t)
	if _, err := Run(ctx, rec.job(t), in, &mixfake.Host{}, ffmpeg, Options{Dir: lib, Name: "x", Stems: true}); err == nil {
		t.Fatal("cancelled export succeeded")
	}
	if left, _ := os.ReadDir(lib); len(left) != 0 {
		t.Fatalf("left behind: %v", left)
	}
}

func TestSafeName(t *testing.T) {
	for in, want := range map[string]string{"a/b": "a b", "..": "untitled", "con": "_con", "  crystal cave 3. ": "crystal cave 3", "": "untitled"} {
		if got := SafeName(in); got != want {
			t.Errorf("%q → %q, want %q", in, got, want)
		}
	}
}
