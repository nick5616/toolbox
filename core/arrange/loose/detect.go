// Package loose cuts the loose sounds a producer would keep out of a song or a
// stem: drum hits and loops, bass notes, stabs and chords, words and breaths.
package loose

import (
	"fmt"
	"math"
	"slices"
	"strings"
)

// The kinds of loose sound, in the order they are shown.
const (
	Kick    = "kick"
	Snare   = "snare"
	Clap    = "clap"
	Hat     = "hat"
	OpenHat = "open-hat"
	Perc    = "perc"
	Loop    = "loop"
	Bass    = "bass"
	Stab    = "stab"
	Chord   = "chord"
	Texture = "texture"
	Word    = "word"
	Shout   = "shout"
	Adlib   = "ad-lib"
	Breath  = "breath"
)

// Kinds is every kind with its folder, the word in a file's name and how many
// one round keeps.
var Kinds = []struct {
	ID, Folder, Name string
	Keep             int
}{
	{Kick, "Kicks", "kick", 4},
	{Snare, "Snares", "snare", 4},
	{Clap, "Claps", "clap", 2},
	{Hat, "Hats", "hat", 4},
	{OpenHat, "Open hats", "open hat", 3},
	{Perc, "Percussion", "perc", 4},
	{Loop, "Loops", "loop", 2},
	{Bass, "Bass notes", "bass", 12},
	{Stab, "Stabs", "stab", 6},
	{Chord, "Chords", "chord", 6},
	{Texture, "Textures", "texture", 2},
	{Word, "Words", "vox word", 8},
	{Shout, "Shouts", "vox shout", 4},
	{Adlib, "Ad-libs", "vox ad-lib", 4},
	{Breath, "Breaths", "vox breath", 3},
}

// The roles of a file: what can be cut from it.
const (
	Drums  = "drums"
	Low    = "bass"
	Music  = "music"
	Vocals = "vocals"
	Mix    = "mix"
)

// Span is a stretch in milliseconds, with its words when they are known.
type Span struct {
	StartMs, EndMs float64
	Text           string
}

// Heard is what listening to the file already found. Every field may be empty.
type Heard struct {
	HitsMs []float64
	// BarsMs is every downbeat, one more than there are whole bars.
	BarsMs []float64
	Sung   []Span
	Words  []Span
	Chords []string // one per beat from BarsMs[0]
}

// Cut is one sound to take out of a file, in samples.
type Cut struct {
	Kind     string
	From, To int
	// FadeOut is in samples; a loop fades 2 ms at both ends.
	FadeOut int
	// Note is a bass note ("A1"), a chord ("Dm") or the word sung.
	Note  string
	Score float64
	// Print tells near-duplicates apart.
	Print []float64
}

// Sec is where the cut starts, in seconds.
func (c Cut) Sec(rate int) float64 { return float64(c.From) / float64(rate) }

// Distance says how different two cuts sound (0 = the same).
func Distance(a, b []float64) float64 {
	if len(a) != len(b) || len(a) < nBand+1 {
		return math.Inf(1)
	}
	d := 0.0
	for i := range nBand {
		d += math.Abs(a[i] - b[i])
	}
	d /= nBand
	// length, in doublings; a different note is a different sound
	d += 3 * math.Abs(a[nBand]-b[nBand])
	for i := nBand + 1; i < len(a); i++ {
		d += 3 * math.Abs(a[i]-b[i])
	}
	return d
}

// Near is the distance under which two cuts are the same sound to a producer.
const Near = 3.5

func printOf(s spectrum, x []float32, rate int) []float64 {
	p := append([]float64{}, s.bands[:]...)
	p = append(p, math.Log2(float64(len(x))/float64(rate)+0.01))
	// how it dies away: the level of four quarters
	for q := 0; q < 4; q++ {
		p = append(p, math.Max(-48, db(rmsOf(x[len(x)*q/4:len(x)*(q+1)/4])/(rmsOf(x)+1e-9)))/12)
	}
	return p
}

type finder struct {
	x     []float32
	rate  int
	h     Heard
	at    []int // attacks
	loud  float64
	found []Cut
}

func (f *finder) ms(n float64) int { return int(n * float64(f.rate) / 1000) }

// Find returns every candidate, best first within its kind. Pick chooses.
func Find(x []float32, rate int, role string, h Heard) []Cut {
	f := &finder{x: x, rate: rate, h: h}
	if len(x) < rate/2 {
		return nil
	}
	env, _ := envelope(x, rate, 20)
	sorted := slices.Clone(env)
	slices.Sort(sorted)
	f.loud = sorted[len(sorted)*98/100]
	if f.loud < 0.01 {
		return nil // silence
	}
	rough := onsets(x, rate)
	for _, ms := range h.HitsMs {
		i := f.ms(ms)
		if i < len(x) && !slices.ContainsFunc(rough, func(r int) bool { return abs(r-i) < f.ms(40) }) {
			rough = append(rough, i)
		}
	}
	for _, r := range rough {
		f.at = append(f.at, attack(x, rate, r))
	}
	slices.Sort(f.at)
	f.at = slices.CompactFunc(f.at, func(a, b int) bool { return abs(b-a) < f.ms(45) })
	switch role {
	case Drums:
		f.drums()
		f.loops(2)
	case Low:
		f.bass()
	case Vocals:
		f.voice()
	case Music:
		f.music(Stab, Chord)
		f.texture()
	default: // a whole mix: less, and only what survives being one
		f.loops(2)
		f.music(Stab)
		f.texture()
	}
	slices.SortStableFunc(f.found, func(a, b Cut) int {
		if a.Score != b.Score {
			if a.Score > b.Score {
				return -1
			}
			return 1
		}
		return a.From - b.From
	})
	return f.found
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

// tail ends a sound that starts at from: where it has died by floor dB, where
// the next thing starts, or after longest.
func (f *finder) tail(from, next int, longest, floor float64) (to int, peak float64, cutShort bool) {
	end := min(len(f.x), from+f.ms(longest))
	if next > from && next-f.ms(3) < end {
		end = next - f.ms(3)
	}
	if end <= from {
		return from, 0, true
	}
	peak = peakOf(f.x[from:min(end, from+f.ms(80))])
	step := f.ms(8)
	low := peak * math.Pow(10, floor/20)
	for a := from + f.ms(30); a+3*step <= end; a += step {
		if peakOf(f.x[a:a+3*step]) < low {
			return a + 2*step, peak, false
		}
	}
	return end, peak, peakOf(f.x[max(from, end-step):end]) > 3*low
}

// isolation is how quiet it was just before, in dB under the hit.
func (f *finder) isolation(from int, peak float64) float64 {
	pre := peakOf(f.x[max(0, from-f.ms(30)):max(0, from-f.ms(2))])
	return math.Min(36, math.Max(0, db(peak)-db(pre)))
}

func (f *finder) add(kind string, from, to, fade int, note string, score float64, s spectrum) {
	switch kind {
	case Texture, Breath:
	case Word, Shout, Adlib: // a soft consonant is part of the word
		from = f.trim(from, to, 0.03)
	default:
		from = f.trim(from, to, 0.1)
	}
	p := printOf(s, f.x[from:to], f.rate)
	f.found = append(f.found, Cut{Kind: kind, From: from, To: to, FadeOut: fade, Note: note, Score: score, Print: p})
}

// trim starts a cut within a millisecond of its attack (where it first
// reaches the share of its peak), on a zero crossing when there is one there.
func (f *finder) trim(from, to int, share float64) int {
	p := peakOf(f.x[from:min(to, from+f.ms(80))])
	k := from
	for k < to-1 && math.Abs(float64(f.x[k])) < share*p {
		k++
	}
	first := max(from, k-f.ms(1)+1)
	best := first
	for i := k; i > first; i-- {
		if (f.x[i-1] <= 0) != (f.x[i] <= 0) || f.x[i] == 0 {
			return i
		}
		if math.Abs(float64(f.x[i])) < math.Abs(float64(f.x[best])) {
			best = i
		}
	}
	return best
}

func (f *finder) fadeFor(from, to int, cutShort bool) int {
	if cutShort {
		return min((to-from)/3, f.ms(30))
	}
	return min((to-from)/4, f.ms(10))
}

// micro counts the separate bursts in the first 45 ms (a clap is several).
func micro(x []float32, rate int) int {
	env, _ := envelope(x[:min(len(x), rate*45/1000)], rate, 2)
	top := 0.0
	for _, v := range env {
		top = math.Max(top, v)
	}
	n, low := 0, true
	for _, v := range env {
		switch {
		case low && v > 0.6*top:
			n, low = n+1, false
		case v < 0.3*top:
			low = true
		}
	}
	return n
}

// classify names a drum hit, and how clearly it is one (0..1).
func classify(x []float32, rate int) (string, float64, spectrum) {
	s := look(x[:min(len(x), rate*120/1000)], rate)
	// how long until it has lost 20 dB
	env, _ := envelope(x, rate, 10)
	top, decay := 0.0, float64(len(env))*10
	for _, v := range env {
		top = math.Max(top, v)
	}
	for i := len(env) - 1; i >= 0; i-- {
		if env[i] > top/10 {
			decay = float64(i+1) * 10
			break
		}
	}
	bottom := s.sub + s.low
	switch {
	case s.sub > 0.45 && bottom > 0.7 && s.high < 0.12 && s.centroid < 900:
		return Kick, math.Min(1, bottom-s.high*2), s
	case s.high+s.pres > 0.6 && bottom < 0.12 && s.high > 0.35:
		if decay >= 200 {
			return OpenHat, s.high + s.pres - bottom, s
		}
		return Hat, s.high + s.pres - bottom, s
	case s.sub < 0.15 && s.mid+s.pres > 0.5 && micro(x, rate) >= 3 && s.flat > 0.15 && decay < 450:
		return Clap, s.mid + s.pres, s
	case s.sub < 0.5 && s.low+s.mid > 0.3 && s.pres+s.high > 0.12 && s.flat > 0.08 && decay >= 40 && decay < 700:
		return Snare, math.Min(1, 0.4+s.flat+s.pres+s.high), s
	case s.sub > 0.45:
		return "", 0, s // a kick with something on top: two hits at once
	}
	return Perc, 0.4, s
}

func (f *finder) drums() {
	for i, from := range f.at {
		next := 0
		if i+1 < len(f.at) {
			next = f.at[i+1]
		}
		to, peak, short := f.tail(from, next, 900, -45)
		if to-from < f.ms(45) || peak < 0.1*f.loud {
			continue
		}
		kind, sure, s := classify(f.x[from:to], f.rate)
		long := float64(to-from) / float64(f.rate)
		want := map[string]float64{Kick: 0.35, Snare: 0.35, Clap: 0.3, Hat: 0.12, OpenHat: 0.45, Perc: 0.25}[kind]
		iso := f.isolation(from, peak)
		if iso < 3 || kind == "" {
			continue // it starts inside something else
		}
		room := math.Min(1, long/want)
		if short {
			room *= 0.7
		}
		level := math.Max(0, 1+db(peak/f.loud)/24)
		f.add(kind, from, to, f.fadeFor(from, to, short), "", 2*iso/36+2*room+level+2*sure, s)
	}
}

// loops takes the bars that sound like the bars around them, so they go round.
func (f *finder) loops(keep int) {
	bars := f.h.BarsMs
	if len(bars) < 3 {
		return
	}
	type bar struct {
		from, to int
		v        []float64
		rms      float64
	}
	var all []bar
	for i := 0; i+1 < len(bars); i++ {
		a, b := f.ms(bars[i]), f.ms(bars[i+1])
		if a < 0 || b > len(f.x) || b <= a {
			continue
		}
		v := make([]float64, 32)
		for k := range 32 {
			v[k] = rmsOf(f.x[a+(b-a)*k/32 : a+(b-a)*(k+1)/32])
		}
		all = append(all, bar{a, b, v, rmsOf(f.x[a:b])})
	}
	like := func(a, b bar) float64 {
		var d, s float64
		for k := range a.v {
			d += math.Abs(a.v[k] - b.v[k])
			s += a.v[k] + b.v[k]
		}
		if s == 0 {
			return 0
		}
		return 1 - 2*d/s
	}
	for i, b := range all {
		if b.rms < 0.12*f.loud {
			continue
		}
		rep := 0.0
		if i > 0 {
			rep += like(all[i-1], b)
		}
		if i+1 < len(all) {
			rep += like(b, all[i+1])
		}
		// the start moves to a crossing and the length stays exact
		from := b.from
		if near := attack(f.x, f.rate, b.from); abs(near-b.from) < f.ms(20) {
			from = near
		}
		to := min(len(f.x), from+b.to-b.from)
		// the end must be quiet or land where the next hit starts
		edge := peakOf(f.x[max(0, to-f.ms(3)):to]) / (peakOf(f.x[from:to]) + 1e-9)
		s := look(f.x[from:to], f.rate)
		c := Cut{Kind: Loop, From: from, To: to, FadeOut: f.ms(3), Score: 3*rep/2 + b.rms/f.loud - edge}
		c.Print = printOf(s, f.x[from:to], f.rate)
		// loops differ by their pattern
		for k := 0; k < 16; k++ {
			c.Print = append(c.Print, math.Min(2, (b.v[2*k]+b.v[2*k+1])/(2*b.rms+1e-9))/2)
		}
		f.found = append(f.found, c)
	}
}

var noteNames = []string{"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"}

// NoteName is a frequency as a note ("A1" = 55 Hz).
func NoteName(hz float64) (string, int) {
	m := int(math.Round(69 + 12*math.Log2(hz/440)))
	return fmt.Sprintf("%s%d", noteNames[((m%12)+12)%12], m/12-1), m
}

func (f *finder) bass() {
	for i, from := range f.at {
		next := 0
		if i+1 < len(f.at) {
			next = f.at[i+1]
		}
		to, peak, short := f.tail(from, next, 2000, -36)
		if to-from < f.ms(160) || peak < 0.15*f.loud {
			continue
		}
		win := min(to-from-f.ms(20), f.ms(140))
		hz, sure := pitch(f.x[from+f.ms(20):from+f.ms(20)+win], f.rate, 30, 350)
		if sure < 0.8 {
			continue
		}
		name, midi := NoteName(hz)
		// one note only: stop where the pitch leaves it
		for a := from + f.ms(120); a+win <= to; a += f.ms(60) {
			h2, s2 := pitch(f.x[a:a+win], f.rate, 30, 350)
			if s2 > 0.7 {
				if _, m2 := NoteName(h2); m2 != midi {
					to, short = a+win/3, true
					break
				}
			}
		}
		long := float64(to-from) / float64(f.rate)
		if long < 0.16 {
			continue
		}
		s := look(f.x[from:to], f.rate)
		f.add(Bass, from, to, f.fadeFor(from, to, short), name, 2*f.isolation(from, peak)/36+3*math.Min(1, long/0.6)+4*sure+peak/f.loud, s)
		c := &f.found[len(f.found)-1]
		c.Print = append(c.Print, float64(midi))
	}
}

func (f *finder) chordAt(from int) string {
	if len(f.h.BarsMs) < 2 {
		return ""
	}
	ms := float64(from)*1000/float64(f.rate) + 40
	for i := 0; i+1 < len(f.h.BarsMs); i++ {
		a, b := f.h.BarsMs[i], f.h.BarsMs[i+1]
		if ms >= a && ms < b {
			k := i*4 + int(4*(ms-a)/(b-a))
			if k < len(f.h.Chords) {
				return f.h.Chords[k]
			}
		}
	}
	return ""
}

// music takes short struck sounds as stabs and ones that hold as chords.
func (f *finder) music(kinds ...string) {
	for i, from := range f.at {
		next, after := 0, 0
		if i+1 < len(f.at) {
			next = f.at[i+1]
		}
		// a chord rings through the small onsets inside it
		for after = i + 1; after < len(f.at) && f.at[after]-from < f.ms(900); after++ {
		}
		peakHere := peakOf(f.x[from:min(len(f.x), from+f.ms(80))])
		iso := f.isolation(from, peakHere)
		if peakHere < 0.15*f.loud || iso < 3 {
			continue
		}
		to, peak, short := f.tail(from, next, 1200, -30)
		long := float64(to-from) / float64(f.rate)
		if slices.Contains(kinds, Stab) && long >= 0.12 && long < 1.2 {
			s := look(f.x[from:to], f.rate)
			room := math.Min(1, long/0.4)
			if short {
				room *= 0.5
			}
			f.add(Stab, from, to, f.fadeFor(from, to, short), f.chordAt(from), 3*iso/36+2*room+peak/f.loud, s)
		}
		if !slices.Contains(kinds, Chord) {
			continue
		}
		far := 0
		if after < len(f.at) {
			far = f.at[after]
		}
		to, _, short = f.tail(from, far, 4000, -30)
		if to-from < f.ms(1100) {
			continue
		}
		steady := rmsOf(f.x[from+(to-from)/2:to]) / (rmsOf(f.x[from:from+(to-from)/2]) + 1e-9)
		s := look(f.x[from+f.ms(100):to], f.rate)
		if s.flat > 0.3 {
			continue // noise, not a chord
		}
		f.add(Chord, from, to, f.ms(80), f.chordAt(from), 2*iso/36+math.Min(1, steady)*3+float64(to-from)/float64(f.ms(4000)), s)
	}
}

func (f *finder) texture() {
	n := f.ms(4000)
	env, step := envelope(f.x, f.rate, 100)
	for a := 0; a+n <= len(f.x); a += n / 2 {
		part := env[a/step : (a+n)/step]
		lo, hi := math.Inf(1), 0.0
		for _, v := range part {
			lo, hi = math.Min(lo, v), math.Max(hi, v)
		}
		if lo < 0.04*f.loud || hi > 0.8*f.loud {
			continue // gaps, or not a bed
		}
		f.add(Texture, a, a+n, f.ms(250), "", lo/(hi+1e-9)*4-hi/f.loud, look(f.x[a:a+n], f.rate))
	}
}

// spans is where a voice sounds: from the sung spans when they are known,
// split again at the dips between words.
func (f *finder) spans() []Span {
	env, step := envelope(f.x, f.rate, 10)
	sung := f.h.Sung
	if len(sung) == 0 {
		sung = []Span{{StartMs: 0, EndMs: float64(len(f.x)) * 1000 / float64(f.rate)}}
	}
	var out []Span
	for _, sp := range sung {
		a, b := max(0, f.ms(sp.StartMs-120)/step), min(len(env), f.ms(sp.EndMs+250)/step)
		if b-a < 8 {
			continue
		}
		top := 0.0
		for _, v := range env[a:b] {
			top = math.Max(top, v)
		}
		gate := math.Max(top*0.12, f.loud*0.06)
		start, quiet := -1, 0
		for i := a; i <= b; i++ {
			on := i < b && env[i] > gate
			switch {
			case on:
				if start < 0 {
					start = i
				}
				quiet = 0
			case start >= 0:
				if quiet++; quiet >= 7 || i == b {
					from, to := start*step, (i-quiet+1)*step
					if i == b && quiet == 0 {
						to = b * step
					}
					out = append(out, Span{StartMs: float64(from) * 1000 / float64(f.rate), EndMs: float64(to) * 1000 / float64(f.rate)})
					start, quiet = -1, 0
				}
			}
		}
	}
	return out
}

func (f *finder) voice() {
	spans := f.spans()
	for i, sp := range spans {
		if sp.EndMs-sp.StartMs < 160 || sp.EndMs-sp.StartMs > 2200 {
			continue
		}
		from := attack(f.x, f.rate, f.ms(sp.StartMs))
		next := 0
		if i+1 < len(spans) {
			next = attack(f.x, f.rate, f.ms(spans[i+1].StartMs))
		}
		to, _, short := f.tail(from, next, sp.EndMs-sp.StartMs+450, -40)
		if to-from < f.ms(160) {
			continue
		}
		body := f.x[from:min(to, f.ms(sp.EndMs))]
		if len(body) == 0 {
			continue
		}
		peak, level := peakOf(body), rmsOf(body)
		if peak < 0.12*f.loud {
			continue
		}
		gapBefore, gapAfter := 9999.0, 9999.0
		if i > 0 {
			gapBefore = sp.StartMs - spans[i-1].EndMs
		}
		if i+1 < len(spans) {
			gapAfter = spans[i+1].StartMs - sp.EndMs
		}
		words := []string{}
		for _, w := range f.h.Words {
			if m := (w.StartMs + w.EndMs) / 2; m >= sp.StartMs && m < sp.EndMs {
				words = append(words, strings.Trim(w.Text, " .,!?\"'"))
			}
		}
		if len(words) > 3 {
			words = words[:3]
		}
		s := look(body, f.rate)
		kind := Word
		switch {
		case peak > 0.85*f.loud && level > 0.35*f.loud && sp.EndMs-sp.StartMs < 1200:
			kind = Shout
		case gapBefore > 900 && gapAfter > 900:
			kind = Adlib
		}
		room := math.Min(1, math.Min(gapBefore, gapAfter)/250)
		score := 3*f.isolation(from, peak)/36 + 2*room + level/f.loud + (1 - s.flat)
		if short {
			score--
		}
		f.add(kind, from, to, f.fadeFor(from, to, short), strings.Join(words, " "), score, s)
	}
	f.breaths(spans)
}

// breaths are the airy noises just before a line.
func (f *finder) breaths(spans []Span) {
	env, step := envelope(f.x, f.rate, 10)
	for i, sp := range spans {
		end := f.ms(sp.StartMs) / step
		first := max(0, end-90)
		if i > 0 {
			first = max(first, f.ms(spans[i-1].EndMs+80)/step)
		}
		start := -1
		for k := first; k <= min(end, len(env)); k++ {
			on := k < min(end, len(env)) && env[k] > 0.012*f.loud && env[k] < 0.3*f.loud
			if on && start < 0 {
				start = k
			}
			if !on && start >= 0 {
				from, to := start*step, k*step
				start = -1
				if to-from < f.ms(160) || to-from > f.ms(800) {
					continue
				}
				s := look(f.x[from:to], f.rate)
				if s.flat < 0.08 || s.sub > 0.25 || s.centroid < 1200 {
					continue // a tail or a rumble, not breath
				}
				f.add(Breath, from, to, f.ms(30), "", s.flat*4+f.isolation(from, peakOf(f.x[from:to]))/36, s)
			}
		}
	}
}

func count(cuts []Cut, note string) int {
	n := 0
	for _, c := range cuts {
		if c.Kind == Bass && c.Note == note {
			n++
		}
	}
	return n
}

// Pick chooses a round from the candidates: the best of each kind that don't
// sound like one already chosen, taken (had before) or thrown out.
func Pick(found []Cut, rate int, mix bool, have [][]float64, taken []float64) []Cut {
	var out []Cut
	for _, k := range Kinds {
		keep := k.Keep
		if mix {
			keep = (keep + 1) / 3
			if k.ID == Loop {
				keep = 2
			}
		}
		n := 0
		var best float64
		for _, c := range found {
			if c.Kind != k.ID || n >= keep {
				continue
			}
			if n == 0 {
				best = c.Score
			} else if c.Score < best-3 {
				break // a handful of good ones beats a full set
			}
			sec := c.Sec(rate)
			if slices.ContainsFunc(taken, func(t float64) bool { return math.Abs(t-sec) < 0.15 }) {
				continue
			}
			// one drummer's kicks are alike: ask for more than "not the same"
			near := Near
			if k.ID == Kick || k.ID == Snare || k.ID == Clap || k.ID == Loop {
				near = 5.5
			}
			// percussion is what the named drums aren't
			if k.ID == Perc && slices.ContainsFunc(out, func(o Cut) bool { return o.Kind != Perc && Distance(o.Print, c.Print) < 7 }) {
				continue
			}
			same := func(p []float64) bool { return Distance(p, c.Print) < near }
			if slices.ContainsFunc(have, same) || slices.ContainsFunc(out, func(o Cut) bool { return o.Kind == c.Kind && same(o.Print) }) {
				continue
			}
			// a bass line leans on one note: three of it are plenty
			if k.ID == Bass && count(out, c.Note) >= 3 {
				continue
			}
			out = append(out, c)
			n++
		}
	}
	return out
}
