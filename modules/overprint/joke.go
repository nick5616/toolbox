package overprint

// Joke beat: the swears and shouts in the voices, landing on the beat. And the
// oldest joke in music: a line that ends early, right on the word, with
// everything stopping for it.

import (
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"

	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

var (
	// what gets starred out counts too: a transcript may do that by itself
	swearWord = regexp.MustCompile(`(?i)^(mother|god|bull|horse|dumb|bad|jack|dip|holy)?-?(fuck|f\*+|fuk|shit|sh\*+|bitch|b\*+ch|damn|dammit|damnit|ass|asses|asshole|arse|hell|bastard|crap|piss|dick|cock|prick|bollocks|bugger|wank|tits|balls|screw)(er|ers|ed|in|ing|s|es|y|ty|face|head|hole|it|up|off|ton)*$`)
	shoutWord = regexp.MustCompile(`(?i)^(h+e+y+|y+e+a+h*|y+e+s+|y+u+p+|o+h+|o+o+h+|w+o+o+|w+o+a+h*|w+h+o+a+|u+g+h+|u+h+|h+u+h+|h+a+|a+h+|a+w+|y+o+|w+o+w+|n+o+|n+a+h*|w+h+a+t+|s+t+o+p+|g+o+|g+o+d+|jesus|christ|please|boom|bang|pow|brr+|skrr+t?|damn|gosh|omg|wtf|lol|yeehaw|hallelujah|baby|help|shut|loser|idiot|stupid|crazy|dead|die|money|drunk|party)$`)
	trimWord  = regexp.MustCompile(`^[^\p{L}*]+|[^\p{L}*]+$`)
)

// quip is a word worth landing on a beat.
type quip struct {
	source   string
	from, to float64 // in its own bars
	swear    bool
	good     float64 // how much of a moment it is
}

// quips are what a voice has to offer, best first. Without words, short loud
// phrases count as shouts.
func quips(src arrange.Source, t *arrange.Track) (out []quip) {
	if t == nil || src.Grid.BPM <= 0 {
		return nil
	}
	at := func(ms float64) float64 { return tracks.MsBar(src.Grid, ms) }
	loud := func(from, to float64) float64 {
		v := 0.3
		if i := int(at(from)); i >= 0 && i < len(t.Energy) {
			v = float64(t.Energy[i])
		}
		hit := 0.0
		for i, ms := range t.HitsMs {
			if ms > from-60 && ms < to && i < len(t.HitsAmt) {
				hit = math.Max(hit, float64(t.HitsAmt[i]))
			}
		}
		return v + hit
	}
	add := func(from, to float64, swear bool, more float64) {
		// a word held on is still one word: no more than half a bar of it
		q := quip{source: src.ID, from: at(from - 12), swear: swear, good: loud(from, to) + more}
		q.to = math.Min(at(to+30), q.from+0.5)
		if q.to-q.from > 0.03 && q.from >= 0 {
			out = append(out, q)
		}
	}
	for _, w := range t.Sung {
		text := trimWord.ReplaceAllString(w.Text, "")
		switch {
		case swearWord.MatchString(text):
			add(w.StartMs, w.EndMs, true, 1)
		case shoutWord.MatchString(text), strings.HasSuffix(strings.TrimSpace(w.Text), "!"):
			add(w.StartMs, w.EndMs, false, 0)
		}
	}
	if len(t.Sung) == 0 {
		for _, p := range t.Phrases {
			if long := p.EndMs - p.StartMs; long > 80 && long < 900 {
				add(p.StartMs, p.EndMs, false, 0)
			}
		}
		// nothing short: the hardest syllables there are
		if len(out) == 0 {
			for i, ms := range t.HitsMs {
				if i < len(t.HitsAmt) && t.HitsAmt[i] > 0.6 {
					add(ms, ms+350, false, 0)
				}
			}
		}
	}
	slices.SortStableFunc(out, func(a, b quip) int { return cmpFloat(b.good, a.good) })
	return out[:min(len(out), 40)]
}

func cmpFloat(a, b float64) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	}
	return 0
}

// silly are the speeds a voice is made a fool of at.
var silly = []float64{1, 1.5, 0.667, 2, 1, 0.5}

func (x *twister) joke() {
	swears := x.dial("swears", 100) / 100
	shouts := x.dial("shouts", 100*math.Min(1, 0.3+0.7*x.amount)) / 100
	every := x.dial("every", []float64{8, 4, 2, 1}[min(3, int(x.amount*4))])
	beat := (x.dial("beat", 4) - 1) / 4
	says := int(x.dial("says", pick(x.amount > 0.55, 3, 1)))
	cut := x.dial("cut", 1) >= 0.5
	stop := x.dial("stop", pick(x.amount > 0.3, 2, 1)) / 4
	voices := x.dial("silly", onOff(x.amount > 0.8)) >= 0.5
	roll := x.dial("roll", onOff(x.amount > 0.5)) >= 0.5
	clean := x.dial("clean", 0) >= 0.5

	var bad, loud []quip
	for _, s := range x.b.Score.Sources {
		if partOfRole(s.Role) != "voice" {
			continue
		}
		for _, q := range quips(s, x.b.Tracks[s.ID]) {
			if q.swear {
				bad = append(bad, q)
			} else {
				loud = append(loud, q)
			}
		}
	}
	if len(bad)+len(loud) == 0 {
		return
	}
	var laid []arrange.Block
	said := []float64{} // where a joke already is
	near := func(bar, gap float64) bool {
		return slices.ContainsFunc(said, func(v float64) bool { return math.Abs(v-bar) < gap })
	}
	quiet := func(from, to float64, spare func(i int) bool) {
		x.over(from, to, func(i int, a, z float64) {
			if !spare(i) {
				x.move(i, arrange.MoveDropOut, a, z, nil)
			}
		})
	}
	// the drums have the last word
	tss := func(end float64) {
		if roll {
			x.over(end-0.25, end, func(i int, a, z float64) {
				if x.part(i) == "drums" {
					x.move(i, arrange.MoveStutter, a, z, map[string]float64{"div": 16})
				}
			})
		}
	}
	halt := func(from, to float64, voice string) {
		quiet(from, to, func(i int) bool {
			return x.part(i) == "voice" && x.b.Score.Blocks[i].Source == voice
		})
		if roll && to-from >= 0.45 { // room for the drums to come back first
			for i := range x.b.Score.Blocks {
				if b := &x.b.Score.Blocks[i]; x.part(i) == "drums" && len(b.Moves) > 0 {
					m := &b.Moves[len(b.Moves)-1]
					if m.Kind == arrange.MoveDropOut && strings.HasPrefix(m.ID, "tw-"+x.id) && math.Abs(b.Bar+m.At+m.Bars-to) < 1e-6 && m.Bars > 0.3 {
						m.Bars -= 0.25
					}
				}
			}
			tss(to)
		}
	}

	// 1. in the lines as they are sung: the line ends on the word
	all := slices.Concat(bad, loud)
	if cut || clean {
		for i := range len(x.b.Score.Blocks) {
			b := x.b.Score.Blocks[i]
			if x.part(i) != "voice" || b.Muted || b.Loop || b.Reverse {
				continue
			}
			lines := x.lines(i)
			for _, q := range all {
				if q.source != b.Source || !q.swear && !cut {
					continue
				}
				a, z := b.Bar+(q.from-b.Offset)/speedOf(b), b.Bar+(q.to-b.Offset)/speedOf(b)
				if a < b.Bar-0.01 || z > b.Bar+b.Bars+0.01 || !x.within(a) || !x.within(z) {
					continue
				}
				if clean && q.swear {
					x.move(i, arrange.MoveDropOut, a, z, nil)
					y := x.say(q, a, b.GainDB, 1)
					y.Reverse, y.Bars = true, z-a
					laid = append(laid, y)
				}
				if !cut || near(a, math.Max(4, every)) || !q.swear && x.rng.Float64() > shouts*0.5 || q.swear && x.rng.Float64() > swears {
					continue
				}
				said = append(said, a)
				// what is left of the line never comes
				back := math.Ceil(z*4-0.05)/4 + stop
				end := back
				for _, l := range lines {
					if l[0] < a+0.05 && l[1] > z {
						end = math.Max(end, l[1])
					}
				}
				if end = math.Min(end, b.Bar+b.Bars); end-z > 0.03 {
					x.move(i, arrange.MoveDropOut, z, end, nil)
				}
				if back-z > 0.03 {
					halt(z, back, "")
				}
			}
		}
	}

	// 2. on the beat, all the way along
	last := x.secs[len(x.secs)-1]
	end := math.Min(x.to, last.Bar+last.Bars)
	n := 0
	for w := math.Floor(x.from/every) * every; w < end; w += every {
		bar := w + math.Max(0, every-1) + beat
		if every < 1 {
			bar = w + math.Mod(beat, every)
		}
		if !x.within(bar) || bar >= end-0.05 || near(bar, math.Min(1, every)) {
			continue
		}
		var from []quip
		if len(bad) > 0 && x.rng.Float64() < swears {
			from = bad
		} else if len(loud) > 0 && x.rng.Float64() < shouts {
			from = loud
		}
		if len(from) == 0 {
			continue
		}
		// the best ones, never the same twice running
		q := from[(n+x.rng.IntN(2))%len(from)]
		n++
		speed := 1.0
		if voices {
			speed = silly[x.rng.IntN(len(silly))]
		}
		y := x.say(q, bar, 1.5, speed)
		if y.Bars > end-bar {
			y.Bars = end - bar
			x.marks[len(x.marks)-1].Bars = y.Bars
		}
		if clean && q.swear {
			y.Reverse = true
		}
		// it isn't talked over
		quiet(bar, bar+y.Bars, func(i int) bool { return x.part(i) != "voice" })
		// f-f-f-: the start of it, on the sixteenths before
		for k := 1; k < says; k++ {
			if at := bar - float64(k)/16; at > x.from {
				p := x.say(q, at, 0.5, speed)
				p.Bars, p.FadeOut = math.Min(p.Bars, 1.0/20), 0.01
				x.marks[len(x.marks)-1].Bars = p.Bars
				laid = append(laid, p)
			}
		}
		laid = append(laid, y)
		// at the end of a section the band stops to hear it
		ends := slices.ContainsFunc(x.secs, func(s arrange.Section) bool {
			d := s.Bar + s.Bars - bar
			return d > 0 && d <= 1
		})
		if stop > 0 && ends {
			halt(bar, math.Min(end, math.Ceil(bar+0.05)), q.source)
		}
	}
	x.b.Score.Blocks = append(x.b.Score.Blocks, laid...)
}

// say is a word at a bar.
func (x *twister) say(q quip, bar, gain, speed float64) arrange.Block {
	y := plainBlock(q.source, bar, (q.to-q.from)/speed, q.from, gain, "")
	y.ID = fmt.Sprintf("tw-%s-say%d", x.id, len(x.marks))
	y.Speed, y.FadeIn, y.FadeOut = speed, 0.004, 0.02
	y.OnPurpose = append(y.OnPurpose, arrange.PromiseClean, arrange.PromiseWords)
	x.mark(q.source, bar, bar+y.Bars)
	return y
}
