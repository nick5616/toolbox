package loose

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// Measures the engine on real stems (never committed). LOOSE_REAL=<dir of
// song folders> LOOSE_OUT=<dir> go test -run TestMeasureReal -v
func TestMeasureReal(t *testing.T) {
	real, out := os.Getenv("LOOSE_REAL"), os.Getenv("LOOSE_OUT")
	if real == "" {
		t.Skip("no real songs")
	}
	ffmpeg, _ := exec.LookPath("ffmpeg")
	if v := os.Getenv("LOOSE_FFMPEG"); v != "" {
		ffmpeg = v
	}
	roles := map[string]string{"Drums": Drums, "Bass": Low, "Other": Music, "Vocals": Vocals}
	type stat struct {
		n                             int
		onset, noise, tail, dup, zero float64
		classes                       []string
	}
	stats := map[string]*stat{}
	dirs, _ := filepath.Glob(filepath.Join(real, "*"))
	song := 0
	for _, dir := range dirs {
		files, _ := os.ReadDir(dir)
		if len(files) == 0 {
			continue
		}
		var bars []float64
		found := false
		for _, f := range files {
			name := f.Name()
			role := ""
			for suf, r := range roles {
				if strings.HasSuffix(name, " - "+suf+".flac") {
					role = r
				}
			}
			if role == "" {
				continue
			}
			if !found {
				found = true
				song++
			}
			start := time.Now()
			a, err := Decode(context.Background(), ffmpeg, filepath.Join(dir, name))
			if err != nil {
				t.Fatal(err)
			}
			h := Heard{}
			if b, err := os.ReadFile(os.Getenv("LOOSE_HEARD") + "/" + fmt.Sprintf("%d-%s.json", song, role)); err == nil {
				_ = json.Unmarshal(b, &h)
			}
			if role == Drums && len(h.BarsMs) == 0 {
				h.BarsMs = bars
			}
			mono := a.Mono()
			got := Find(mono, a.Rate, role, h)
			picked := Pick(got, a.Rate, false, nil, nil)
			sounds, err := Save(out, fmt.Sprintf("Song %d", song), a, picked)
			if err != nil {
				t.Fatal(err)
			}
			took := time.Since(start)
			count := map[string]int{}
			for i, c := range picked {
				s := stats[c.Kind]
				if s == nil {
					s = &stat{dup: math.Inf(1)}
					stats[c.Kind] = s
				}
				count[c.Kind]++
				s.n++
				x := mono[c.From:c.To]
				p := peakOf(x)
				// onset error: from the start to the first sample at -20 dB of the attack peak
				p80 := peakOf(x[:min(len(x), a.Rate*80/1000)])
				k := 0
				for k < len(x) && math.Abs(float64(x[k])) < p80/10 {
					k++
				}
				s.onset += float64(k) * 1000 / float64(a.Rate)
				s.noise += db(rmsOf(mono[max(0, c.From-a.Rate*5/1000):c.From]) / p)
				r := Render(a, c)
				s.tail += db(rmsOf(r[max(0, len(r)-a.Rate*a.Channels*3/1000):]) / peakOf(r))
				s.zero += math.Abs(float64(x[0])) / p
				for _, o := range picked[:i] {
					if o.Kind == c.Kind {
						s.dup = math.Min(s.dup, Distance(o.Print, c.Print))
					}
				}
				if c.Kind == Kick || c.Kind == Snare || c.Kind == Hat || c.Kind == OpenHat || c.Kind == Clap {
					sp := look(mono[c.From:min(c.To, c.From+a.Rate*120/1000)], a.Rate)
					s.classes = append(s.classes, fmt.Sprintf("sub %.2f low %.2f mid %.2f pres %.2f high %.2f cen %.0f flat %.2f %.0fms", sp.sub, sp.low, sp.mid, sp.pres, sp.high, sp.centroid, sp.flat, sounds[i].Ms))
				}
			}
			keys := []string{}
			for k, v := range count {
				keys = append(keys, fmt.Sprintf("%s %d", k, v))
			}
			slices.Sort(keys)
			t.Logf("song %d %-6s %.0fs audio: %.1fs, %d candidates, %d kept: %s (hits %d, sung %d, bars %d)", song, role, float64(len(mono))/float64(a.Rate), took.Seconds(), len(got), len(picked), strings.Join(keys, ", "), len(h.HitsMs), len(h.Sung), len(h.BarsMs))
		}
	}
	for _, k := range Kinds {
		if s := stats[k.ID]; s != nil {
			n := float64(s.n)
			t.Logf("%-9s n=%2d onset %.2f ms, before %.0f dB, tail %.0f dB, first sample %.3f, closest pair %.1f", k.ID, s.n, s.onset/n, s.noise/n, s.tail/n, s.zero/n, s.dup)
			if os.Getenv("LOOSE_SPECTRA") != "" {
				for _, c := range s.classes {
					t.Log("    " + c)
				}
			}
		}
	}
}
