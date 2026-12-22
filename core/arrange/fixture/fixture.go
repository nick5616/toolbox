// Package fixture makes the music tools' test sounds: loops, one-shots, click
// tracks and whole four-stem songs, computed from a seed. Tests and sandbox QA
// use only these; real songs never enter the repo (SPEC "Test material").
package fixture

import (
	"encoding/binary"
	"fmt"
	"math"
	"math/rand/v2"
	"os"
	"path/filepath"
)

// SR is every fixture's sample rate.
const SR = 44100

// Sound is stereo audio, -1..1.
type Sound struct{ L, R []float64 }

// New makes silence.
func New(seconds float64) Sound {
	n := int(math.Round(seconds * SR))
	return Sound{make([]float64, n), make([]float64, n)}
}

func (s Sound) add(i int, l, r float64) {
	if i >= 0 && i < len(s.L) {
		s.L[i] += l
		s.R[i] += r
	}
}

// Write saves 16-bit WAV.
func (s Sound) Write(path string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	b := make([]byte, 44, 44+len(s.L)*4)
	copy(b, "RIFF")
	binary.LittleEndian.PutUint32(b[4:], uint32(36+len(s.L)*4))
	copy(b[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(b[16:], 16)
	binary.LittleEndian.PutUint16(b[20:], 1)
	binary.LittleEndian.PutUint16(b[22:], 2)
	binary.LittleEndian.PutUint32(b[24:], SR)
	binary.LittleEndian.PutUint32(b[28:], SR*4)
	binary.LittleEndian.PutUint16(b[32:], 4)
	binary.LittleEndian.PutUint16(b[34:], 16)
	copy(b[36:], "data")
	binary.LittleEndian.PutUint32(b[40:], uint32(len(s.L)*4))
	q := func(v float64) uint16 { return uint16(int16(math.Max(-1, math.Min(1, v)) * 32767)) }
	for i := range s.L {
		b = binary.LittleEndian.AppendUint16(b, q(s.L[i]))
		b = binary.LittleEndian.AppendUint16(b, q(s.R[i]))
	}
	return os.WriteFile(path, b, 0o644)
}

func hz(m float64) float64 { return 440 * math.Pow(2, (m-69)/12) }

// Kick, Snare, Hat, Bass, Pluck, Pad and Voice add one note at sec.
func Kick(s Sound, sec, amp float64) {
	at, ph := int(sec*SR), 0.0
	for i := 0; i < SR*3/10; i++ {
		t := float64(i) / SR
		ph += 2 * math.Pi * (46 + 130*math.Exp(-t*32)) / SR
		v := amp * math.Sin(ph) * math.Exp(-t*11)
		s.add(at+i, v, v)
	}
}

func noiseHit(s Sound, r *rand.Rand, sec, amp, decay, bright, pan float64) {
	at, lp := int(sec*SR), 0.0
	for i := 0; i < int(SR*5/decay); i++ {
		x := r.Float64()*2 - 1
		lp += (x - lp) * (1 - bright)
		v := amp * (x - lp*bright) * math.Exp(-float64(i)/SR*decay)
		s.add(at+i, v*(1-pan), v*(1+pan))
	}
}

func Snare(s Sound, r *rand.Rand, sec, amp float64) {
	noiseHit(s, r, sec, amp*.7, 24, .5, 0)
	at := int(sec * SR)
	for i := 0; i < SR/10; i++ {
		t := float64(i) / SR
		v := amp * .4 * math.Sin(2*math.Pi*196*t) * math.Exp(-t*34)
		s.add(at+i, v, v)
	}
}

func Hat(s Sound, r *rand.Rand, sec, amp float64) { noiseHit(s, r, sec, amp, 90, .92, .25) }

func Bass(s Sound, midi, sec, length, amp float64) {
	at, f, lp := int(sec*SR), hz(midi), 0.0
	for i := 0; i < int(length*SR); i++ {
		t := float64(i) / SR
		e := math.Min(1, t/.004) * math.Min(1, (length-t)/.02)
		lp += (2*math.Mod(f*t, 1) - 1 - lp) * (.03 + .16*math.Exp(-t*9))
		v := amp * e * (.6*lp + .5*math.Sin(2*math.Pi*f*t))
		s.add(at+i, v, v)
	}
}

func Pluck(s Sound, midi, sec, amp, pan float64) {
	at, f := int(sec*SR), hz(midi)
	for i := 0; i < SR; i++ {
		t := float64(i) / SR
		v := amp * math.Sin(2*math.Pi*f*t+2.2*math.Exp(-t*7)*math.Sin(2*math.Pi*f*2.002*t)) * math.Exp(-t*4.5) * math.Min(1, t/.003)
		s.add(at+i, v*(1-pan), v*(1+pan))
	}
}

func Pad(s Sound, midi, sec, length, amp float64) {
	at := int(sec * SR)
	for i := 0; i < int(length*SR); i++ {
		t := float64(i) / SR
		e := math.Min(1, t/.4) * math.Min(1, (length-t)/.3)
		s.add(at+i, amp*e*math.Sin(2*math.Pi*hz(midi)*1.002*t), amp*e*math.Sin(2*math.Pi*hz(midi)*.998*t+1))
	}
}

// Voice is a vowel-like singer with vibrato.
func Voice(s Sound, midi, sec, length, amp float64, vowel int) {
	forms := [][3]float64{{800, 1150, 2900}, {350, 2000, 2800}, {450, 800, 2830}, {600, 1040, 2250}}[((vowel%4)+4)%4]
	at, ph := int(sec*SR), 0.0
	for i := 0; i < int(length*SR); i++ {
		t := float64(i) / SR
		f := hz(midi) * (1 + .008*math.Sin(2*math.Pi*5.4*t)*math.Min(1, t/.25))
		ph += f / SR
		v := 0.0
		for h := 1; h <= 18; h++ {
			w := 0.0
			for k, c := range forms {
				d := (float64(h)*f - c) / (90 + 40*float64(k))
				w += []float64{1, .6, .3}[k] / (1 + d*d)
			}
			v += w * math.Sin(2*math.Pi*ph*float64(h))
		}
		v *= amp * .5 * math.Min(1, t/.03) * math.Min(1, (length-t)/.07)
		s.add(at+i, v, v)
	}
}

// Clicks is a click track: an accented tick on every downbeat.
func Clicks(bpm, seconds, firstMs float64) Sound {
	s := New(seconds)
	for b := 0; ; b++ {
		t := firstMs/1000 + float64(b)*60/bpm
		if t >= seconds {
			return s
		}
		f, a := 1000.0, .5
		if b%4 == 0 {
			f, a = 1600, .9
		}
		at := int(math.Round(t * SR))
		for i := 0; i < SR/50; i++ {
			v := a * math.Cos(2*math.Pi*f*float64(i)/SR) * math.Exp(-float64(i)/SR*300)
			s.add(at+i, v, v)
		}
	}
}

// Kit is a loop-based set of the user's "own sounds" at a tempo, 4 bars each,
// in D minor: drums, bass, chords, lead, pad and voice, plus one-shots.
func Kit(bpm float64, seed uint64) map[string]Sound {
	r := rand.New(rand.NewPCG(seed, 29))
	beat := 60 / bpm
	L := 16 * beat
	chords := [][]float64{{50, 57, 60, 65}, {46, 53, 58, 62}, {53, 57, 60, 64}, {48, 55, 60, 64}}
	drums, bass, keys, lead, pad, voice := New(L), New(L), New(L), New(L), New(L), New(L)
	for q := 0; q < 64; q++ {
		t := float64(q) * beat / 4
		switch q % 16 {
		case 0, 8, 10:
			Kick(drums, t, .85)
		case 4, 12:
			Snare(drums, r, t, .7)
		}
		if q%2 == 0 {
			Hat(drums, r, t, .16+.1*float64(q%4/2))
		}
	}
	for b, c := range chords {
		t0 := float64(b) * 4 * beat
		for _, st := range []float64{0, 3, 6, 8, 11, 14} {
			Bass(bass, c[0]-12, t0+st*beat/4, beat/2*.95, .6)
		}
		for i, st := range []float64{0, 3, 6, 10, 13} {
			for k, m := range c {
				Pluck(keys, m+12*float64(i%2), t0+st*beat/4, .12, (float64(k)-1.5)*.3)
			}
		}
		for _, m := range c {
			Pad(pad, m+12, t0, 4*beat, .09)
		}
		for i := 0; i < 4; i++ {
			Pluck(lead, c[r.IntN(4)]+24, t0+float64(i)*beat+beat/2, .3, .2)
			if i != 3 {
				Voice(voice, c[(i+b)%4]+12, t0+float64(i)*beat, beat*.8, .4, i+b)
			}
		}
	}
	kick, snare, hat := New(.4), New(.4), New(.15)
	Kick(kick, 0, .9)
	Snare(snare, r, 0, .8)
	Hat(hat, r, 0, .5)
	return map[string]Sound{"drums": drums, "bass": bass, "chords": keys, "lead": lead, "pad": pad, "voice": voice, "kick": kick, "snare": snare, "hat": hat}
}

// Song is a four-stem song with real structure: intro, verse, chorus, verse,
// chorus, break, chorus (8 bars each), starting firstMs into the file and
// transposed by shift semitones.
func Song(bpm float64, shift float64, firstMs float64, seed uint64) map[string]Sound {
	r := rand.New(rand.NewPCG(seed, 31))
	beat, off := 60/bpm, firstMs/1000
	parts := []string{"intro", "verse", "chorus", "verse", "chorus", "break", "chorus"}
	L := off + float64(len(parts))*32*beat + 1
	d, b, o, v := New(L), New(L), New(L), New(L)
	prog := map[string][][]float64{"verse": {{50, 57, 60, 65}, {46, 53, 58, 62}}, "chorus": {{53, 57, 60, 64}, {48, 55, 60, 64}, {50, 57, 60, 65}, {46, 53, 58, 62}}}
	prog["intro"], prog["break"] = prog["verse"], prog["verse"]
	mel := []float64{62, 65, 64, 60, 62, 57, 60, 65}
	for p, name := range parts {
		loud := map[string]float64{"intro": .5, "verse": .7, "chorus": 1, "break": .4}[name]
		for bar := 0; bar < 8; bar++ {
			t0 := off + (float64(p*8+bar))*4*beat
			c := prog[name][bar%len(prog[name])]
			if name != "intro" && name != "break" {
				for q := 0; q < 16; q++ {
					t := t0 + float64(q)*beat/4
					if q == 0 || q == 8 || (name == "chorus" && q == 10) {
						Kick(d, t, .8*loud)
					}
					if q == 4 || q == 12 {
						Snare(d, r, t, .7*loud)
					}
					if q%2 == 0 {
						Hat(d, r, t, .2*loud)
					}
				}
				for i := 0; i < 8; i++ {
					Bass(b, c[0]-12+shift, t0+float64(i)*beat/2, beat/2*.9, .55*loud)
				}
			}
			for i := 0; i < 4; i++ {
				for k, m := range c {
					Pluck(o, m+shift, t0+float64(i)*beat, .13*loud, (float64(k)-1.5)*.25)
				}
			}
			if name == "chorus" || (name == "verse" && bar%2 == 0) {
				for i := 0; i < 3; i++ {
					Voice(v, mel[(bar*3+i)%8]+shift, t0+float64(i)*beat+beat/8, beat*.75, .45*loud, bar+i)
				}
			}
		}
	}
	return map[string]Sound{"drums": d, "bass": b, "other": o, "vocals": v}
}

// WriteAll writes every fixture under dir: kit-<bpm>/, song-a/, song-b/,
// clicks/, and odd/ (silent, one second, mono-like, very quiet).
func WriteAll(dir string) error {
	save := func(sub string, m map[string]Sound) error {
		for n, s := range m {
			if err := s.Write(filepath.Join(dir, sub, n+".wav")); err != nil {
				return err
			}
		}
		return nil
	}
	quiet := New(8)
	Pad(quiet, 57, 0, 8, .0005)
	short := New(1)
	Pluck(short, 62, 0, .5, 0)
	for sub, m := range map[string]map[string]Sound{
		"kit-120": Kit(120, 1), "kit-136": Kit(136, 2),
		"song-a": Song(100, 0, 180, 3), "song-b": Song(128, 3, 420, 4),
		"clicks": {"click-100": Clicks(100, 240, 0), "click-128": Clicks(128, 240, 250)},
		"odd":    {"silent": New(10), "one-second": short, "quiet": quiet},
	} {
		if err := save(sub, m); err != nil {
			return fmt.Errorf("write %s: %w", sub, err)
		}
	}
	return nil
}
