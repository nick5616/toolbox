package overprint

import (
	"context"
	"crypto/sha1"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/deps"
	"toolbox/core/proc"
)

// A song that can't keep time still has drums in it: its cleanest hits are cut
// out as one-shots, and its quietest sustained stretch as a texture.

const (
	cutRate   = 44100
	cutPer    = 2    // one-shots of each kind
	cutLongMs = 500  // the longest one-shot
	cutGapMs  = 90   // a hit needs this much to itself
	texSec    = 2.0  // the texture's length
	cutFloor  = 0.08 // quieter hits are noise
)

type cut struct {
	Kind     string // kick | snare | hat | texture
	From, To int    // samples
}

// bands splits a hit's energy: the share under ~200 Hz and over ~4 kHz.
func bands(x []float32) (low, high float64) {
	lpA := 1 - math.Exp(-2*math.Pi*200/cutRate)
	hpA := 1 - math.Exp(-2*math.Pi*4000/cutRate)
	var lp, hp, all, lo, hi float64
	for _, s := range x {
		v := float64(s)
		lp += lpA * (v - lp)
		hp += hpA * (v - hp)
		all += v * v
		lo += lp * lp
		hi += (v - hp) * (v - hp)
	}
	if all == 0 {
		return 0, 0
	}
	return lo / all, hi / all
}

func peakOf(x []float32) float64 {
	p := 0.0
	for _, s := range x {
		p = math.Max(p, math.Abs(float64(s)))
	}
	return p
}

// findCuts chooses what to cut from a mono signal given its onsets (ms).
func findCuts(x []float32, onsets []float64) []cut {
	at := func(ms float64) int { return max(0, min(len(x), int(ms/1000*cutRate))) }
	type found struct {
		c     cut
		score float64
	}
	by := map[string][]found{}
	for i, ms := range onsets {
		next := ms + cutLongMs
		if i+1 < len(onsets) {
			next = math.Min(next, onsets[i+1])
		}
		if next-ms < cutGapMs {
			continue
		}
		a, b := at(ms-3), at(next-4)
		if b-a < cutRate*cutGapMs/2000 {
			continue
		}
		p := peakOf(x[a:min(b, a+cutRate/20)])
		if p < cutFloor {
			continue
		}
		low, high := bands(x[a:b])
		kind := "snare"
		switch {
		case low > 0.5:
			kind = "kick"
		case high > 0.45:
			kind = "hat"
		}
		// loud and with room to ring is clean
		by[kind] = append(by[kind], found{cut{kind, a, b}, p * math.Sqrt(float64(b-a)/cutRate)})
	}
	var out []cut
	for _, kind := range []string{"kick", "snare", "hat"} {
		f := by[kind]
		slices.SortStableFunc(f, func(a, b found) int {
			switch {
			case a.score > b.score:
				return -1
			case a.score < b.score:
				return 1
			}
			return a.c.From - b.c.From
		})
		for _, c := range f[:min(cutPer, len(f))] {
			out = append(out, c.c)
		}
	}
	// The texture: the quietest stretch that isn't silence.
	n := int(texSec * cutRate)
	best, at0 := math.Inf(1), -1
	for a := 0; a+n <= len(x); a += n / 2 {
		sum := 0.0
		for _, s := range x[a : a+n] {
			sum += float64(s) * float64(s)
		}
		if rms := math.Sqrt(sum / float64(n)); rms > 0.01 && rms < best {
			best, at0 = rms, a
		}
	}
	if at0 >= 0 {
		out = append(out, cut{"texture", at0, at0 + n})
	}
	return out
}

// writeCut saves a stretch as a mono 16-bit WAV with short fades.
func writeCut(path string, x []float32, fade int) error {
	data := len(x) * 2
	b := make([]byte, 0, 44+data)
	le := binary.LittleEndian
	b = append(b, "RIFF"...)
	b = le.AppendUint32(b, uint32(36+data))
	b = append(b, "WAVEfmt "...)
	b = le.AppendUint32(b, 16)
	b = le.AppendUint16(b, 1)
	b = le.AppendUint16(b, 1)
	b = le.AppendUint32(b, cutRate)
	b = le.AppendUint32(b, cutRate*2)
	b = le.AppendUint16(b, 2)
	b = le.AppendUint16(b, 16)
	b = append(b, "data"...)
	b = le.AppendUint32(b, uint32(data))
	for i, s := range x {
		g := 1.0
		if i < fade/8 {
			g = float64(i) / float64(fade/8)
		}
		if left := len(x) - 1 - i; left < fade {
			g = math.Min(g, float64(left)/float64(fade))
		}
		v := math.Max(-1, math.Min(1, float64(s)*g))
		b = le.AppendUint16(b, uint16(int16(v*32767)))
	}
	return os.WriteFile(path, b, 0o644)
}

// decodeMono reads any sound as mono samples at cutRate.
func (m *Module) decodeMono(ctx context.Context, path string) ([]float32, error) {
	if m.cfg.Resolve == nil {
		return nil, core.Errorf(core.CodeInternal, "Overprint isn't set up")
	}
	ffmpeg, err := m.cfg.Resolve(ctx, deps.FFmpeg)
	if err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp("", "overprint-cut-")
	if err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't make room to cut").WithCause(err)
	}
	defer os.RemoveAll(dir)
	raw := filepath.Join(dir, "a.f32")
	res, err := proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: []string{"-hide_banner", "-nostdin", "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", fmt.Sprint(cutRate), "-f", "f32le", raw}})
	if err != nil {
		return nil, err
	}
	if res.ExitCode != 0 {
		return nil, core.Errorf(core.CodeInternal, "Couldn't read %s", filepath.Base(path))
	}
	b, err := os.ReadFile(raw)
	if err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't read %s", filepath.Base(path)).WithCause(err)
	}
	out := make([]float32, len(b)/4)
	for i := range out {
		out[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[i*4:]))
	}
	return out, nil
}

// CutHits cuts one-shots and a texture out of a song and adds them to the sheet.
func (s *Service) CutHits(doc Document, group string) (Added, error) {
	i := slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == group })
	if i < 0 {
		return Added{}, core.Errorf(core.CodeNotFound, "That song isn't on the sheet")
	}
	g := doc.Groups[i]
	var pick Track
	for _, role := range []string{"drums", "full-mix", "instrumental", ""} {
		for _, t := range g.Tracks {
			if pick.ID == "" && (string(t.Role) == role || role == "") && s.m.look(t.Path) != nil {
				pick = t
			}
		}
	}
	tr := s.m.look(pick.Path)
	if tr == nil {
		return Added{}, core.ValidationError("Listen to this song first", nil)
	}
	ctx := context.Background()
	x, err := s.m.decodeMono(ctx, pick.Path)
	if err != nil {
		return Added{}, err
	}
	cuts := findCuts(x, tr.HitsMs)
	if len(cuts) == 0 {
		return Added{}, core.ValidationError(fmt.Sprintf("No clean hits in “%s”", g.Name), nil).WithHint("A drum stem gives much better ones: split the song first")
	}
	sum := sha1.Sum([]byte(pick.Path))
	dir := filepath.Join(s.m.cfg.StateDir, "cuts", hex.EncodeToString(sum[:6]))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return Added{}, core.Errorf(core.CodeInternal, "Couldn't save the cuts").WithCause(err)
	}
	name := strings.Map(func(r rune) rune {
		if strings.ContainsRune(`/\:*?"<>|`, r) {
			return '-'
		}
		return r
	}, g.Name)
	doc.Sounds = slices.Clone(doc.Sounds)
	count := map[string]int{}
	added := 0
	for _, c := range cuts {
		count[c.Kind]++
		path := filepath.Join(dir, fmt.Sprintf("%s %s %d.wav", name, c.Kind, count[c.Kind]))
		if err := writeCut(path, x[c.From:c.To], cutRate/100); err != nil {
			return Added{}, core.Errorf(core.CodeInternal, "Couldn't save the cuts").WithCause(err)
		}
		if slices.ContainsFunc(doc.Sounds, func(x Sound) bool { return x.Path == path }) {
			continue
		}
		snd := Sound{ID: newID("s"), Path: path, Kind: "one-shot", Hit: c.Kind, Use: "can"}
		if c.Kind == "texture" {
			snd.Kind, snd.Hit = "texture", ""
		}
		doc.Sounds = append(doc.Sounds, snd)
		added++
	}
	note := fmt.Sprintf("Cut %d sounds from “%s”.", added, g.Name)
	return Added{Doc: doc, Groups: []string{}, Notes: []string{note}}, nil
}
