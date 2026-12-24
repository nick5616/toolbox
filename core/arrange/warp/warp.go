package warp

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/tracks"
	"toolbox/core/proc"
)

// version changes whenever the same request would give different sound.
const version = 1

const sampleRate = 44100

// Spec is one warped copy of a file.
type Spec struct {
	Path string       `json:"path"`
	Grid arrange.Grid `json:"grid"` // the file's own, folded or not
	// Tempo is the piece's; Shift is semitones.
	Tempo float64 `json:"tempo"`
	Shift float64 `json:"shift"`
	// Formant keeps a voice sounding like itself when it is shifted.
	Formant bool `json:"formant"`
	// Tone moves the formants by themselves, in semitones on top of that.
	Tone float64 `json:"tone,omitempty"`
	// From and To are the bars of Grid (folded to Tempo) worth stretching, so a
	// long song with a little in use is quick. Both zero = the whole file.
	From float64 `json:"from,omitempty"`
	To   float64 `json:"to,omitempty"`
}

// Result is a warped file: steady at Spec.Tempo, bar 0 exactly at Grid.FirstMs.
type Result struct {
	Path string       `json:"path"`
	Grid arrange.Grid `json:"grid"`
	Sec  float64      `json:"sec"`
}

// Needed reports whether the file has to be rewritten at all: a steady song
// already at the tempo (or half or double it) and in its own key plays as is.
func Needed(s Spec) bool {
	if s.Grid.BPM <= 0 || s.Tempo <= 0 {
		return false
	}
	if math.Abs(s.Shift) > 1e-6 || math.Abs(s.Tone) > 1e-6 {
		return true
	}
	if !s.Grid.Steady && len(s.Grid.BarsMs) > 1 {
		return true
	}
	return Stretch(s.Grid.BPM, s.Tempo) > 0.0005
}

// Name is the cache name of a request: everything that changes the sound.
func Name(s Spec) string {
	g, _ := Fold(s.Grid, s.Tempo)
	h := sha1.New()
	fmt.Fprintf(h, "%d|%.4f|%.3f|%t|%t|%.4f|%.3f", version, s.Tempo, s.Shift, s.Formant && s.Shift != 0, g.Steady, g.BPM, g.FirstMs)
	if s.Tone != 0 {
		fmt.Fprintf(h, "|tone %.3f", s.Tone)
	}
	if !g.Steady {
		for _, b := range g.BarsMs {
			fmt.Fprintf(h, "|%.2f", b)
		}
	}
	if s.To > s.From {
		fmt.Fprintf(h, "|window %.3f %.3f", s.From, s.To)
	}
	return hex.EncodeToString(h.Sum(nil)[:10])
}

// Dir is where a file key's warped copies are kept.
func Dir(cacheDir, key string) string { return filepath.Join(cacheDir, key, "warp") }

// Lookup returns the cached copy, if there is one.
func Lookup(cacheDir, key string, s Spec) (Result, bool) {
	base := filepath.Join(Dir(cacheDir, key), Name(s))
	b, err := os.ReadFile(base + ".json")
	if err != nil {
		return Result{}, false
	}
	var r Result
	if json.Unmarshal(b, &r) != nil {
		return Result{}, false
	}
	// The cache may have moved with the support folder. Copies made before
	// 2026-12-23 are 32-bit WAVs.
	for _, ext := range []string{".flac", ".wav"} {
		r.Path = base + ext
		if _, err := os.Stat(r.Path); err == nil {
			return r, true
		}
	}
	return Result{}, false
}

// Anchor pins a source frame to an output frame.
type Anchor struct{ Src, Out int64 }

// Plan is the time map of a warp. Pure.
type Plan struct {
	// Pad is silence put before the source when its first downbeat is before
	// the file starts.
	Pad int64
	// Lead is the output frame of bar 0.
	Lead int64
	// Frames is the output length asked for.
	Frames  int64
	Ratio   float64 // overall time ratio (output ÷ padded source)
	Anchors []Anchor
}

// TimeMap pins every bar line of the source (frames long at 44.1 kHz) to its
// place in the piece, so error never adds up over a song.
func TimeMap(grid arrange.Grid, tempo float64, frames int64) (Plan, error) {
	g, _ := Fold(grid, tempo)
	if g.BPM <= 0 || tempo <= 0 || frames <= 0 {
		return Plan{}, core.ValidationError("This sound has no beat to stretch to", nil)
	}
	toFrame := func(ms float64) int64 { return int64(math.Round(ms * sampleRate / 1000)) }
	barOut := 240 / tempo * sampleRate
	var p Plan
	first := tracks.BarMs(g, 0)
	if f := toFrame(first); f < 0 {
		p.Pad = -f
	}
	n := frames + p.Pad
	firstSrc := toFrame(first) + p.Pad
	p.Lead = int64(math.Round(float64(firstSrc) * g.BPM / tempo))
	durMs := float64(frames) * 1000 / sampleRate
	end := tracks.MsBar(g, durMs)
	p.Frames = p.Lead + int64(math.Round(end*barOut))
	p.Ratio = float64(p.Frames) / float64(n)
	if firstSrc > 0 && p.Lead > 0 {
		p.Anchors = append(p.Anchors, Anchor{firstSrc, p.Lead})
	}
	last := Anchor{firstSrc, p.Lead}
	for k := 1; float64(k) < end; k++ {
		a := Anchor{toFrame(tracks.BarMs(g, float64(k))) + p.Pad, p.Lead + int64(math.Round(float64(k)*barOut))}
		if a.Src <= last.Src || a.Out <= last.Out || a.Src >= n-1 || a.Out >= p.Frames-1 {
			continue
		}
		p.Anchors = append(p.Anchors, a)
		last = a
	}
	return p, nil
}

// Tools are the two programs a warp runs.
type Tools struct{ FFmpeg, RubberBand string }

var percent = regexp.MustCompile(`(\d{1,3})%`)

// Run makes (or finds) the warped copy of the file with cache key `key`.
func Run(ctx context.Context, t Tools, cacheDir, key string, s Spec, progress func(float64)) (Result, error) {
	if r, ok := Lookup(cacheDir, key, s); ok {
		return r, nil
	}
	if t.RubberBand == "" {
		return Result{}, core.ErrDependencyMissing("rubberband", "Install it with the Music pack")
	}
	if t.FFmpeg == "" {
		return Result{}, core.ErrDependencyMissing("ffmpeg", "Install it in Settings → Tool packs")
	}
	if progress == nil {
		progress = func(float64) {}
	}
	dir := Dir(cacheDir, key)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return Result{}, fmt.Errorf("warp cache: %w", err)
	}
	work, err := os.MkdirTemp(dir, ".work-*")
	if err != nil {
		return Result{}, fmt.Errorf("warp cache: %w", err)
	}
	defer os.RemoveAll(work)

	in, out := filepath.Join(work, "in.wav"), filepath.Join(work, "out.wav")
	// A window is cut out first: its own bar 0 is bar From of the song.
	grid, trim := s.Grid, ""
	if s.To > s.From {
		grid, trim = excerpt(s)
	}
	decode := func(pad int64) (int64, error) {
		args := []string{"-v", "error", "-nostdin", "-y", "-i", s.Path, "-map", "a:0", "-ac", "2", "-ar", strconv.Itoa(sampleRate)}
		filters := []string{}
		if trim != "" {
			filters = append(filters, fmt.Sprintf("aresample=%d", sampleRate), trim)
		}
		if pad > 0 {
			filters = append(filters, fmt.Sprintf("adelay=%dS:all=1", pad))
		}
		if len(filters) > 0 {
			args = append(args, "-af", strings.Join(filters, ","))
		}
		args = append(args, "-c:a", "pcm_f32le", "-f", "wav", in)
		if err := run(ctx, t.FFmpeg, args, nil); err != nil {
			return 0, core.Errorf(core.CodeToolFailed, "Couldn't read %s", filepath.Base(s.Path)).WithCause(err)
		}
		r, err := wav.Open(in)
		if err != nil {
			return 0, err
		}
		defer r.Close()
		return int64(r.Frames), nil
	}
	frames, err := decode(0)
	if err != nil {
		return Result{}, err
	}
	p, err := TimeMap(grid, s.Tempo, frames)
	if err != nil {
		return Result{}, err
	}
	if p.Pad > 0 {
		if _, err := decode(p.Pad); err != nil {
			return Result{}, err
		}
	}
	pitch, speed := s.Shift, 1.0
	keep := s.Formant
	if math.Abs(s.Tone) > 1e-6 {
		// Rubber Band can hold formants but not move them. So the copy is made
		// longer and lower with its formants held, then read faster: that lifts
		// both, and only the formants end up away from where the pitch was asked.
		formants := s.Tone
		if !s.Formant {
			formants += s.Shift
		}
		// a whole number of Hz, so that the length comes out to the sample
		speed = math.Round(sampleRate*math.Pow(2, formants/12)) / sampleRate
		pitch, keep = s.Shift-12*math.Log2(speed), true
	}
	var m strings.Builder
	for _, a := range p.Anchors {
		fmt.Fprintf(&m, "%d %d\n", a.Src, int64(math.Round(float64(a.Out)*speed)))
	}
	args := []string{"-3", "--ignore-clipping", "-t", strconv.FormatFloat(p.Ratio*speed, 'f', 12, 64)}
	if len(p.Anchors) > 0 {
		mp := filepath.Join(work, "map.txt")
		if err := os.WriteFile(mp, []byte(m.String()), 0o644); err != nil {
			return Result{}, fmt.Errorf("warp map: %w", err)
		}
		args = append(args, "-M", mp)
	}
	if math.Abs(pitch) > 1e-6 {
		args = append(args, "-p", strconv.FormatFloat(pitch, 'f', 5, 64))
		if keep {
			args = append(args, "-F")
		}
	}
	args = append(args, in, out)
	progress(0.1)
	if err := run(ctx, t.RubberBand, args, func(line string) {
		if m := percent.FindStringSubmatch(line); m != nil {
			if v, err := strconv.Atoi(m[1]); err == nil {
				progress(0.1 + 0.9*float64(min(v, 100))/100)
			}
		}
	}); err != nil {
		if ctx.Err() != nil {
			return Result{}, core.Errorf(core.CodeCancelled, "Cancelled").WithCause(ctx.Err())
		}
		return Result{}, core.Errorf(core.CodeToolFailed, "Rubber Band couldn't stretch %s", filepath.Base(s.Path)).WithCause(err)
	}
	r, err := wav.Open(out)
	if err != nil {
		return Result{}, core.Errorf(core.CodeToolFailed, "Rubber Band couldn't stretch %s", filepath.Base(s.Path)).WithCause(err)
	}
	got, rate := r.Frames, r.Rate
	_ = r.Close()
	if got == 0 {
		return Result{}, core.Errorf(core.CodeToolFailed, "Rubber Band wrote nothing for %s", filepath.Base(s.Path))
	}
	res := Result{
		Path: filepath.Join(dir, Name(s)+".flac"),
		Grid: arrange.Grid{BPM: s.Tempo, FirstMs: float64(p.Lead) * 1000 / float64(rate), Steady: true, Confirmed: true, Confidence: 1},
		Sec:  float64(got) / float64(rate) / speed,
	}
	if s.To > s.From {
		// Bar 0 of the song lies before this file starts.
		res.Grid.FirstMs -= s.From * 240000 / s.Tempo
	}
	meta, err := json.Marshal(res)
	if err != nil {
		return Result{}, fmt.Errorf("warp record: %w", err)
	}
	// FLAC at the mixer's own 16 bits: nothing it would have used is lost, and
	// eight stretched stems load as 200 MB instead of 800.
	packed := filepath.Join(work, "out.flac")
	pack := []string{"-nostdin", "-hide_banner", "-v", "error", "-y", "-i", out}
	if speed != 1 {
		pack = append(pack, "-af", fmt.Sprintf("asetrate=%d,aresample=%d:filter_size=64", int(math.Round(float64(rate)*speed)), rate))
	}
	pack = append(pack, "-c:a", "flac", "-sample_fmt", "s16", "-compression_level", "3", packed)
	if err := run(ctx, t.FFmpeg, pack, func(string) {}); err != nil {
		if ctx.Err() != nil {
			return Result{}, core.Errorf(core.CodeCancelled, "Cancelled").WithCause(ctx.Err())
		}
		return Result{}, core.Errorf(core.CodeToolFailed, "Couldn't save the stretched %s", filepath.Base(s.Path)).WithCause(err)
	}
	if err := os.Rename(packed, res.Path); err != nil {
		return Result{}, fmt.Errorf("save the warped sound: %w", err)
	}
	if err := os.WriteFile(filepath.Join(dir, Name(s)+".json"), meta, 0o644); err != nil {
		return Result{}, fmt.Errorf("warp record: %w", err)
	}
	progress(1)
	return res, nil
}

// lead is how much of the song is kept before a window, for the first attack.
const leadMs = 60.0

// excerpt returns the grid of a spec's window as a file of its own, and the
// FFmpeg filter that cuts it out.
func excerpt(s Spec) (arrange.Grid, string) {
	g, _ := Fold(s.Grid, s.Tempo)
	start := int64(math.Max(0, math.Round((tracks.BarMs(g, s.From)-leadMs)*sampleRate/1000)))
	// a bar past the end, for tails
	end := int64(math.Round(tracks.BarMs(g, s.To+1) * sampleRate / 1000))
	cut := float64(start) * 1000 / sampleRate
	out := g
	out.FirstMs = tracks.BarMs(g, s.From) - cut
	if !g.Steady && len(g.BarsMs) > 1 {
		out.BarsMs = []float64{}
		for k := s.From; k <= s.To+1+1e-9; k++ {
			out.BarsMs = append(out.BarsMs, tracks.BarMs(g, k)-cut)
		}
	}
	return out, fmt.Sprintf("atrim=start_sample=%d:end_sample=%d,asetpts=PTS-STARTPTS", start, end)
}

func run(ctx context.Context, path string, args []string, onLine func(string)) error {
	var tail []string
	collect := func(line string) {
		if onLine != nil {
			onLine(line)
		}
		tail = append(tail, line)
		if len(tail) > 8 {
			tail = tail[1:]
		}
	}
	res, err := proc.Run(ctx, proc.Spec{Path: path, Args: args, OnStderr: collect, Background: true})
	_ = res
	if err != nil {
		return errors.Join(err, errors.New(strings.Join(tail, " / ")))
	}
	return nil
}
