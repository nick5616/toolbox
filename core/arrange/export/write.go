package export

import (
	"context"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/floor"
	"toolbox/core/proc"
)

type writer struct {
	ctx    context.Context
	job    *core.JobContext
	ffmpeg string
	dir    string // the export folder being built
	work   string // scratch
	base   string // "<piece> <tempo>"
	rate   int
	files  []File
	used   map[string]bool
}

func (w *writer) add(path, kind, name string, from []string) {
	w.files = append(w.files, File{Path: path, Kind: kind, Name: name, from: from})
}

// free makes a name that isn't taken yet (two songs can share a name).
func (w *writer) free(dir, stem string) string {
	p := filepath.Join(dir, stem+".wav")
	for i := 2; w.used[strings.ToLower(p)]; i++ {
		p = filepath.Join(dir, fmt.Sprintf("%s %d.wav", stem, i))
	}
	w.used[strings.ToLower(p)] = true
	return p
}

// write sums each group into a 24-bit file under sub.
func (w *writer) write(lanes map[string]string, gs []*group, trim float64, sub, kind, suffix, mixTo, format string) error {
	dir := filepath.Join(w.dir, filepath.FromSlash(sub))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("create stems folder: %w", err)
	}
	names := make([]string, len(gs))
	out := make([]*wav.Writer, len(gs))
	defer func() {
		for _, o := range out {
			if o != nil {
				_ = o.Close()
			}
		}
	}()
	for i, g := range gs {
		names[i] = w.free(dir, w.base+" "+SafeName(g.name)+suffix)
		f, err := wav.Create(names[i], w.rate, wav.PCM24)
		if err != nil {
			return err
		}
		out[i] = f
	}
	var mix *wav.Writer
	if mixTo != "" {
		f, err := wav.Create(mixTo, w.rate, wav.PCM24)
		if err != nil {
			return err
		}
		mix = f
		defer func() {
			if mix != nil {
				_ = mix.Close()
			}
		}()
	}
	// The unmastered mix is the sum of the stems' own 24-bit values, so the two
	// agree to the last bit.
	var ml, mr []float64
	n := 0
	err := sum(w.ctx, lanes, gs, func(g int, l, r []float64) error {
		n = len(l)
		if g == 0 {
			ml, mr = append(ml[:0], make([]float64, n)...), append(mr[:0], make([]float64, n)...)
		}
		for i := range l {
			l[i] = float64(wav.Quantize(l[i]*trim)) / (1 << 23)
			r[i] = float64(wav.Quantize(r[i]*trim)) / (1 << 23)
			ml[i] += l[i]
			mr[i] += r[i]
		}
		return out[g].Write(l, r)
	}, func() error {
		if mix == nil {
			return nil
		}
		return mix.Write(ml[:n], mr[:n])
	})
	if err != nil {
		return err
	}
	if mix != nil {
		m := mix
		mix = nil
		if err := m.Close(); err != nil {
			return err
		}
	}
	for i, g := range gs {
		f := out[i]
		out[i] = nil
		if err := f.Close(); err != nil {
			return err
		}
		p := names[i]
		if format == "flac" {
			flac := strings.TrimSuffix(p, ".wav") + ".flac"
			if err := w.run(append([]string{"-i", p}, append(flacArgs, flac)...)...); err != nil {
				return err
			}
			if err := os.Remove(p); err != nil {
				return fmt.Errorf("tidy stems: %w", err)
			}
			p = flac
		}
		w.add(p, kind, g.name, g.from)
	}
	return nil
}

func (w *writer) stems(lanes map[string]string, parts, sources []*group, trim float64, mixTo string, o Options) error {
	// The mix needs the part sums even when stems by part aren't wanted.
	sub := "Stems"
	if !o.Stems {
		sub = ".unwanted"
	}
	format := o.StemFormat
	if !o.Stems {
		format = "wav"
	}
	if err := w.write(lanes, parts, trim, sub, KindStem, "", mixTo, format); err != nil {
		return err
	}
	if !o.Stems {
		if err := os.RemoveAll(filepath.Join(w.dir, sub)); err != nil {
			return fmt.Errorf("tidy stems: %w", err)
		}
		kept := w.files[:0]
		for _, f := range w.files {
			if f.Kind != KindStem {
				kept = append(kept, f)
			}
		}
		w.files = kept
	}
	if len(sources) > 0 {
		return w.write(lanes, sources, trim, "Stems/By source", KindSourceStem, "", "", o.StemFormat)
	}
	return nil
}

var flacArgs = []string{"-c:a", "flac", "-sample_fmt", "s32", "-bits_per_raw_sample", "24"}

func (w *writer) run(args ...string) error {
	res, err := proc.Run(w.ctx, proc.Spec{Path: w.ffmpeg, Args: append([]string{"-hide_banner", "-nostdin", "-v", "error", "-n"}, args...)})
	if err != nil {
		if w.ctx.Err() != nil {
			return w.ctx.Err()
		}
		return core.Errorf(core.CodeToolFailed, "FFmpeg couldn't finish the export").WithHint(strings.Join(res.StderrTail, "\n")).WithCause(err)
	}
	return nil
}

// A finish is the master's character: gentle bus compression, then its own
// loudness.
type finish struct {
	chain string
	lufs  float64
}

var finishes = map[string]finish{
	"clean":    {"acompressor=threshold=0.14:ratio=1.6:attack=25:release=250:knee=4", -14},
	"club":     {"bass=g=1.5:f=90,acompressor=threshold=0.1:ratio=2.2:attack=15:release=160:knee=4", -10},
	"hyperpop": {"treble=g=6:f=3500,acompressor=threshold=0.08:ratio=3.5:attack=5:release=90:knee=3,asoftclip=type=tanh", -8},
}

// ceiling is where true peaks are held, a shade under -1 dBTP.
const ceiling = -1.1

func (w *writer) scratch(name string) string { return filepath.Join(w.work, name) }

// filtered runs a filter chain over in, giving 32-bit float audio.
func (w *writer) filtered(in, chain, name string) (floor.Audio, error) {
	out := w.scratch(name)
	if err := w.run("-i", in, "-af", chain, "-ar", fmt.Sprint(w.rate), "-ac", "2", "-c:a", "pcm_f32le", out); err != nil {
		return floor.Audio{}, err
	}
	defer os.Remove(out)
	return floor.ReadAudio(out)
}

// master compresses, brings to loudness and limits. The result is exactly as
// long as the unmastered mix.
func (w *writer) master(unmastered, name string, target float64) (floor.Audio, error) {
	f, ok := finishes[name]
	if !ok {
		f = finishes["clean"]
	}
	if target < 0 {
		f.lufs = target
	}
	dry, err := floor.ReadAudio(unmastered)
	if err != nil {
		return floor.Audio{}, err
	}
	pressed, err := w.filtered(unmastered, f.chain, "pressed.wav")
	if err != nil {
		return floor.Audio{}, err
	}
	have := floor.LUFS(pressed)
	gain := 0.0
	if have > -100 {
		gain = math.Max(-40, math.Min(40, f.lufs-have))
	}
	var out floor.Audio
	for pass := range 3 {
		// The limiter works 4x oversampled, so it sees the peaks between samples.
		chain := fmt.Sprintf("%s,volume=%.3fdB:precision=float,aresample=%d,alimiter=limit=%.4f:attack=3:release=80:level=false:latency=true,aresample=%d",
			f.chain, gain, w.rate*4, math.Pow(10, (ceiling-0.1)/20), w.rate)
		if out, err = w.filtered(unmastered, chain, fmt.Sprintf("master%d.wav", pass)); err != nil {
			return floor.Audio{}, err
		}
		short := f.lufs - floor.LUFS(out)
		if have <= -100 || short < 0.6 {
			break
		}
		gain += short
	}
	n := len(dry.L)
	out.L, out.R = fit(out.L, n), fit(out.R, n)
	if tp := floor.TruePeakDB(out); tp > ceiling {
		scale(out, ceiling-tp)
	}
	return out, nil
}

func fit(s []float64, n int) []float64 {
	if len(s) >= n {
		return s[:n]
	}
	return append(s, make([]float64, n-len(s))...)
}

func scale(a floor.Audio, db float64) {
	g := math.Pow(10, db/20)
	for i := range a.L {
		a.L[i] *= g
		a.R[i] *= g
	}
}

// mixes writes the mastered mix in each format asked for.
func (w *writer) mixes(a floor.Audio, formats []string, inputs []string) error {
	master := w.scratch("mastered.wav")
	if err := wav.Write(master, w.rate, wav.PCM24, a.L, a.R); err != nil {
		return err
	}
	done := map[string]bool{}
	for _, f := range formats {
		if done[f] {
			continue
		}
		done[f] = true
		out := filepath.Join(w.dir, w.base+"."+f)
		switch f {
		case "wav":
			if err := wav.Write(out, w.rate, wav.PCM24, a.L, a.R); err != nil {
				return err
			}
		case "flac":
			if err := w.run(append([]string{"-i", master}, append(flacArgs, out)...)...); err != nil {
				return err
			}
		case "mp3":
			if err := w.mp3(master, out); err != nil {
				return err
			}
		}
		w.add(out, KindMix, "", inputs)
	}
	return nil
}

// mp3 encodes at 320k, turning down until what decodes stays under -1 dBTP.
func (w *writer) mp3(master, out string) error {
	trim := 0.0
	for pass := 0; ; pass++ {
		if err := w.run("-i", master, "-af", fmt.Sprintf("volume=%.3fdB:precision=float", trim), "-c:a", "libmp3lame", "-b:a", "320k", out); err != nil {
			return err
		}
		a, err := w.filtered(out, "anull", fmt.Sprintf("mp3-%d.wav", pass))
		if err != nil {
			return err
		}
		tp := floor.TruePeakDB(a)
		if tp <= -1 || pass >= 2 {
			return nil
		}
		trim += ceiling - tp
		if err := os.Remove(out); err != nil {
			return fmt.Errorf("re-encode: %w", err)
		}
	}
}
