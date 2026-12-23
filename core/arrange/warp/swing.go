package warp

import (
	"context"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/tracks"
)

// Swing on a recording. Every pair of slices keeps its length: the first is
// made longer and the second shorter by the same amount, so what falls between
// the beats comes late and the beats themselves never move. Each slice keeps
// its attack exactly as it was; the difference is taken from (or put into) its
// tail at the place where the join shows least. A stretcher can't do this: with
// a pin on every sixteenth Rubber Band is tens of milliseconds out.

// Late is how far an off slice is pushed, as a share of a slice.
func Late(swing float64) float64 { return math.Max(0, math.Min(1, swing)) / 3 }

func swing(ctx context.Context, t Tools, cacheDir, key string, s Spec, progress func(float64)) (Result, error) {
	if t.FFmpeg == "" {
		return Result{}, core.ErrDependencyMissing("ffmpeg", "Install it in Settings → Tool packs")
	}
	if progress == nil {
		progress = func(float64) {}
	}
	straight := s
	straight.Swing, straight.SwingGrid = 0, 0
	g, _ := Fold(s.Grid, s.Tempo)
	base := Result{Path: s.Path, Grid: g}
	if Needed(straight) {
		var err error
		if base, err = Run(ctx, t, cacheDir, key, straight, func(p float64) { progress(0.8 * p) }); err != nil {
			return Result{}, err
		}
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
	if err := run(ctx, t.FFmpeg, []string{"-v", "error", "-nostdin", "-y", "-i", base.Path, "-map", "a:0", "-ac", "2", "-ar", strconv.Itoa(sampleRate), "-c:a", "pcm_f32le", "-f", "wav", in}, nil); err != nil {
		if ctx.Err() != nil {
			return Result{}, core.Errorf(core.CodeCancelled, "Cancelled").WithCause(ctx.Err())
		}
		return Result{}, core.Errorf(core.CodeToolFailed, "Couldn't read %s", filepath.Base(s.Path)).WithCause(err)
	}
	r, err := wav.Open(in)
	if err != nil {
		return Result{}, err
	}
	n := int(r.Frames)
	l, rr := make([]float64, n), make([]float64, n)
	_, err = r.Read(l, rr)
	_ = r.Close()
	if err != nil {
		return Result{}, err
	}
	progress(0.85)
	Swung(l, rr, base.Grid, s.Swing, s.SwingGrid)
	progress(0.95)
	w, err := wav.Create(out, sampleRate, wav.Float32)
	if err != nil {
		return Result{}, err
	}
	if err := w.Write(l, rr); err != nil {
		_ = w.Close()
		return Result{}, err
	}
	if err := w.Close(); err != nil {
		return Result{}, err
	}
	res := Result{Path: filepath.Join(dir, Name(s)+".flac"), Grid: base.Grid, Sec: float64(n) / sampleRate}
	if err := save(ctx, t, work, out, dir, s, res); err != nil {
		return Result{}, err
	}
	progress(1)
	return res, nil
}

// Swung puts the swing into a recording in place. Pure.
func Swung(l, r []float64, g arrange.Grid, amount float64, grid int) {
	if grid != 8 {
		grid = 16
	}
	if g.BPM <= 0 || amount <= 0 || len(l) == 0 {
		return
	}
	at := func(k int) int {
		return int(math.Round(tracks.BarMs(g, float64(k)/float64(grid)) * sampleRate / 1000))
	}
	from := int(math.Floor(tracks.MsBar(g, 0)*float64(grid)/2)) * 2
	buf := [2][]float64{}
	for k := from; at(k) < len(l); k += 2 {
		a, b, c := at(k), at(k+1), at(k+2)
		if a < 0 || c > len(l) || b <= a || c <= b {
			continue
		}
		late := int(math.Round(Late(amount) * float64(b-a)))
		if late < 16 {
			continue
		}
		pa, pb := splice(l, r, a, b, late), splice(l, r, b, c, -late)
		for i, x := range [][]float64{l, r} {
			buf[i] = join(buf[i][:0], x, a, b, late, pa)
			buf[i] = join(buf[i], x, b, c, -late, pb)
			copy(x[a:c], buf[i])
		}
	}
}

// fade is the length of a join; keep is the attack nothing touches.
const (
	fade = sampleRate * 12 / 1000
	keep = sampleRate * 25 / 1000
)

// splice finds where in [a, b) reading can jump back by d (d > 0, the slice
// gets longer) or ahead by -d, and be noticed least: the two sides sound alike
// there and no attack is heard twice or lost.
func splice(l, r []float64, a, b, d int) int {
	lo, hi := a+keep+max(0, d), b-fade-max(0, -d)
	if hi <= lo {
		return max(a, min(b-1, (a+b)/2))
	}
	best, at := math.Inf(-1), hi
	loud := func(from, n int) float64 {
		e := 1e-9
		for i := max(0, from); i < min(len(l), from+n); i += 6 {
			v := l[i] + r[i]
			e += v * v
		}
		return e / float64(max(1, n))
	}
	all := loud(a, b-a)
	for p := lo; p <= hi; p += 24 {
		q := p - d
		var xy, xx, yy float64
		for i := 0; i < fade; i += 4 {
			if p+i >= len(l) || q+i >= len(l) || q+i < 0 {
				break
			}
			x, y := l[p+i]+r[p+i], l[q+i]+r[q+i]
			xy, xx, yy = xy+x*y, xx+x*x, yy+y*y
		}
		score := xy/math.Sqrt(xx*yy+1e-12) - 0.5*loud(min(p, q), max(d, -d)+fade)/all
		if score > best {
			best, at = score, p
		}
	}
	return at
}

// join appends [a, b) of x to out, d samples longer, jumping at p.
func join(out, x []float64, a, b, d, p int) []float64 {
	out = append(out, x[a:p]...)
	q := p - d
	n := b - q // what is left after the jump
	for i := range n {
		v := x[max(0, min(len(x)-1, q+i))]
		if i < fade && p+i < b {
			t := float64(i) / fade
			v = v*t + x[p+i]*(1-t)
		}
		out = append(out, v)
	}
	return out
}
