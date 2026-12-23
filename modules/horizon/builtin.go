package horizon

import (
	"encoding/binary"
	"math"
	"os"
	"path/filepath"

	"toolbox/core"
)

// The built-in sounds, for someone who has nothing yet: four bars each of
// drums, bass, glass chords and a small lead, all in D minor at 104 BPM.
// Computed here; nothing is sampled or downloaded.

const (
	builtinRate = 44100
	builtinBPM  = 104.0
	builtinBars = 4
	builtinKey  = "D minor"
)

func (m *Module) builtin(path string) bool {
	return m.cfg.StateDir != "" && filepath.Dir(path) == filepath.Join(m.cfg.StateDir, "horizon-sounds")
}

// Builtins writes the built-in sounds (once) and returns their paths.
func (s *Service) Builtins() ([]string, error) {
	dir := filepath.Join(s.m.cfg.StateDir, "horizon-sounds")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't make the built-in sounds").WithCause(err)
	}
	sounds := []struct {
		name string
		make func(*tape)
	}{
		{"Tin kettle drums", builtinDrums},
		{"Low tide bass", builtinBass},
		{"Glass chords", builtinChords},
		{"Paper whistle lead", builtinLead},
	}
	var out []string
	for _, snd := range sounds {
		p := filepath.Join(dir, snd.name+".wav")
		if _, err := os.Stat(p); err != nil {
			t := newTape()
			snd.make(t)
			if err := t.save(p); err != nil {
				return nil, core.Errorf(core.CodeInternal, "Couldn't make the built-in sounds").WithCause(err)
			}
		}
		out = append(out, p)
	}
	return out, nil
}

// tape is a stereo loop whose tails wrap round, so it repeats without a seam.
type tape struct {
	l, r []float64
	seed uint32
}

func newTape() *tape {
	n := int(math.Round(builtinRate * 240 / builtinBPM * builtinBars))
	return &tape{l: make([]float64, n), r: make([]float64, n), seed: 7}
}

func (t *tape) noise() float64 {
	t.seed = t.seed*1664525 + 1013904223
	return float64(t.seed)/2147483648 - 1
}

// add mixes gen over dur seconds from a beat, panned -1..1.
func (t *tape) add(beat, dur, pan float64, gen func(s float64) float64) {
	start := int(math.Round(beat * 60 / builtinBPM * builtinRate))
	count := int(dur * builtinRate)
	gl, gr := math.Cos((pan+1)*math.Pi/4), math.Sin((pan+1)*math.Pi/4)
	for i := range count {
		v := gen(float64(i)/builtinRate) * math.Min(1, float64(i)/60) * math.Min(1, float64(count-i)/400)
		j := (start + i) % len(t.l)
		t.l[j] += v * gl
		t.r[j] += v * gr
	}
}

func (t *tape) save(path string) error {
	peak := 1e-9
	for i := range t.l {
		peak = math.Max(peak, math.Max(math.Abs(t.l[i]), math.Abs(t.r[i])))
	}
	g := 0.7 / peak * 32767
	data := make([]byte, 44+len(t.l)*4)
	copy(data, "RIFF")
	binary.LittleEndian.PutUint32(data[4:], uint32(len(data)-8))
	copy(data[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(data[16:], 16)
	binary.LittleEndian.PutUint16(data[20:], 1)
	binary.LittleEndian.PutUint16(data[22:], 2)
	binary.LittleEndian.PutUint32(data[24:], builtinRate)
	binary.LittleEndian.PutUint32(data[28:], builtinRate*4)
	binary.LittleEndian.PutUint16(data[32:], 4)
	binary.LittleEndian.PutUint16(data[34:], 16)
	copy(data[36:], "data")
	binary.LittleEndian.PutUint32(data[40:], uint32(len(t.l)*4))
	for i := range t.l {
		binary.LittleEndian.PutUint16(data[44+i*4:], uint16(int16(t.l[i]*g)))
		binary.LittleEndian.PutUint16(data[46+i*4:], uint16(int16(t.r[i]*g)))
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func hz(midi float64) float64 { return 440 * math.Pow(2, (midi-69)/12) }

func builtinDrums(t *tape) {
	for bar := range builtinBars {
		b := float64(bar * 4)
		for _, k := range []float64{0, 1.75, 2.5} {
			t.add(b+k, 0.35, 0, func(s float64) float64 {
				return math.Sin(2*math.Pi*(48*s+70*(1-math.Exp(-s*28))/28)) * math.Exp(-s*11)
			})
		}
		for _, k := range []float64{1, 3} {
			t.add(b+k, 0.25, 0.05, func(s float64) float64 {
				return 0.6*t.noise()*math.Exp(-s*22) + 0.35*math.Sin(2*math.Pi*188*s)*math.Exp(-s*30)
			})
		}
		last := 0.0
		for i := range 8 {
			amp := 0.16
			if i%2 == 1 {
				amp = 0.26
			}
			t.add(b+float64(i)/2, 0.07, 0.3, func(s float64) float64 {
				n := t.noise()
				v := n - last
				last = n
				return v * amp * math.Exp(-s*70)
			})
		}
	}
}

var builtinRoots = []float64{38, 34, 41, 36} // Dm, Bb, F, C

func builtinBass(t *tape) {
	for bar, root := range builtinRoots {
		b := float64(bar * 4)
		for _, n := range []struct{ at, len, up float64 }{{0, 1.4, 0}, {1.5, 0.4, 0}, {2, 0.9, 12}, {3, 0.45, 7}, {3.5, 0.45, 0}} {
			f := hz(root + n.up)
			t.add(b+n.at, n.len*60/builtinBPM, 0, func(s float64) float64 {
				return (math.Sin(2*math.Pi*f*s) + 0.35*math.Sin(4*math.Pi*f*s)*math.Exp(-s*6)) * math.Exp(-s*1.6)
			})
		}
	}
}

func builtinChords(t *tape) {
	chords := [][]float64{{62, 65, 69, 72}, {58, 62, 65, 69}, {60, 65, 69, 76}, {60, 64, 67, 74}}
	for bar, notes := range chords {
		b := float64(bar * 4)
		for i, n := range notes {
			f := hz(n)
			pan := float64(i)/3 - 0.5
			for _, hit := range []struct{ at, len, amp float64 }{{0, 2.4, 1}, {2.5, 1.5, 0.6}} {
				t.add(b+hit.at+float64(i)*0.04, hit.len*60/builtinBPM, pan, func(s float64) float64 {
					mod := math.Sin(2*math.Pi*f*s) * 1.3 * math.Exp(-s*3)
					return hit.amp * 0.3 * math.Sin(2*math.Pi*f*s+mod) * math.Exp(-s*1.1)
				})
			}
		}
	}
}

func builtinLead(t *tape) {
	line := []struct{ at, len, note float64 }{
		{0.5, 1, 81}, {1.5, 0.5, 77}, {2, 1.6, 79}, {4.5, 0.5, 77}, {5, 1, 74}, {6, 1.8, 72},
		{8.5, 1, 76}, {9.5, 0.5, 77}, {10, 2, 81}, {12.5, 0.5, 79}, {13, 0.5, 77}, {13.5, 2, 74},
	}
	for _, n := range line {
		f := hz(n.note)
		t.add(n.at, n.len*60/builtinBPM, -0.15, func(s float64) float64 {
			ph := 2*math.Pi*f*s + 0.02*f/5.2*math.Sin(2*math.Pi*5.2*s)*math.Min(1, s*3)
			return 0.5 * (math.Sin(ph) + 0.18*math.Sin(3*ph) + 0.03*t.noise()) * math.Min(1, s*30) * math.Exp(-s*0.7)
		})
	}
}
