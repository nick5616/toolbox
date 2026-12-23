package paperwork

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange"
	"toolbox/modules/loopkit/material"
)

// A punch strip for the common hand-cranked 15-note music box: two octaves of
// the white notes, 41 mm paper, rows 2 mm apart. The tune is moved to C (or A
// minor), folded into range and set on eighth notes.

var boxNames = []string{"C", "D", "E", "F", "G", "A", "B", "c", "d", "e", "f", "g", "a", "b", "c'"}
var boxSteps = []int{0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24}

const (
	eighthMM = 8.0
	stripW   = 41.0
	rowGap   = 2.0
	rowFirst = 6.5
	stripLen = 256.0 // of tune per strip, a whole number of beats
	leadIn   = 14.0  // blank paper to feed the box
)

type hole struct{ eighth, row int }

var pitchClass = map[string]int{"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}

// toWhite is the semitones that take a key to C major or A minor.
func toWhite(key string) int {
	f := strings.Fields(key)
	if len(f) == 0 {
		return 0
	}
	pc, ok := pitchClass[f[0]]
	if !ok {
		return 0
	}
	want := 0
	if strings.Contains(key, "min") {
		want = 9
	}
	d := ((want-pc)%12 + 12) % 12
	if d > 6 {
		d -= 12
	}
	return d
}

// rowOf is the box row nearest a pitch in semitones above the lowest C.
func rowOf(s float64) int {
	for s < -0.5 {
		s += 12
	}
	for s > 24.5 {
		s -= 12
	}
	best := 0
	for i, v := range boxSteps {
		if math.Abs(float64(v)-s) < math.Abs(float64(boxSteps[best])-s) {
			best = i
		}
	}
	return best
}

// punches turns notes into holes on an eighth-note grid, at most `bars` long.
func punches(notes []arrange.Note, key string, bpm float64, bars int) []hole {
	if len(notes) == 0 {
		return nil
	}
	var pitches []float64
	for _, n := range notes {
		pitches = append(pitches, n.Pitch)
	}
	slices.Sort(pitches)
	move := toWhite(key)
	// the octave of C that sits the middle of the tune in the middle of the box
	mid := pitches[len(pitches)/2] + float64(move)
	low := 12 * math.Round((mid-12)/12)
	eighth := 30000 / bpm
	start := notes[0].AtMs
	var out []hole
	seen := map[hole]bool{}
	for _, n := range notes {
		at := int(math.Round((n.AtMs - start) / eighth))
		if at >= bars*8 {
			break
		}
		h := hole{at, rowOf(n.Pitch + float64(move) - low)}
		// a comb tooth needs one slot to settle before it can sound again
		if seen[h] || seen[hole{at - 1, h.row}] {
			continue
		}
		seen[h] = true
		out = append(out, h)
	}
	return out
}

// tune picks the notes to punch: the part that carries a melody.
func tune(sounds []material.Sound) (material.Sound, []arrange.Note) {
	score := func(x material.Sound) int {
		if x.Track == nil || len(x.Track.Notes) < 4 {
			return -1
		}
		switch x.Role {
		case arrange.RoleLeadVocal:
			return 3000 + len(x.Track.Notes)
		case arrange.RoleLead:
			return 2000 + len(x.Track.Notes)
		}
		return len(x.Track.Notes)
	}
	best := sounds[0]
	for _, x := range sounds {
		if score(x) > score(best) {
			best = x
		}
	}
	if score(best) < 0 {
		return best, nil
	}
	return best, best.Track.Notes
}

func drawMusicBox(d *pdfDoc, o Options, holes []hole, from string, moved int) {
	eighths := 0
	for _, h := range holes {
		eighths = max(eighths, h.eighth+1)
	}
	eighths = (eighths + 7) / 8 * 8
	perStrip := int(stripLen / eighthMM)
	strips := (eighths + perStrip - 1) / perStrip
	var p *page
	const x0, perPage = 14.0, 3
	for s := range strips {
		if s%perPage == 0 {
			p = d.add(297, 210)
			p.text(x0, 14, serif, 20, ink, clipText(serif, 20, 180, o.Title))
			note := "for a 15-note music box · the tune of " + from
			if moved != 0 {
				note += fmt.Sprintf(", moved %+d semitones onto the white notes", moved)
			}
			p.text(x0, 20, italic, 10, soft, note)
			p.stroke(ink)
			p.width(0.25)
			p.line(183, 13, 283, 13)
			p.line(183, 11, 183, 15)
			p.line(283, 11, 283, 15)
			p.centred(233, 18, sans, 8, soft, "this line is 100 mm: print at 100%, not “fit to page”")
		}
		top := 27 + float64(s%perPage)*(stripW+14)
		from, to := s*perStrip, min((s+1)*perStrip, eighths)
		lead := 0.0
		if s == 0 {
			lead = leadIn
		}
		length := lead + float64(to-from)*eighthMM
		if s+1 < strips {
			length += 8 // the tab the next strip glues onto
		}
		x := x0 + 0.0
		for i := range boxNames {
			y := top + rowFirst + float64(i)*rowGap
			p.stroke(faint)
			p.width(0.1)
			p.line(x, y, x+length, y)
		}
		for e := from; e <= to; e++ {
			xx := x + lead + float64(e-from)*eighthMM
			p.stroke(faint)
			p.width(0.1)
			if e%8 == 0 {
				p.stroke(soft)
				p.width(0.25)
				p.text(xx+0.6, top+4.4, sans, 5.5, soft, fmt.Sprint(e/8+1))
			}
			p.line(xx, top+rowFirst, xx, top+rowFirst+14*rowGap)
		}
		p.stroke(ink)
		p.width(0.25)
		p.rect(x, top, length, stripW, "S")
		if s == 0 {
			for i, n := range boxNames {
				p.text(x+2+float64(i%2)*3, top+rowFirst+float64(i)*rowGap+0.7, sans, 5.5, ink, n)
			}
			p.text(x+1, top+stripW-2, bold, 7, seal, "START ▸")
		}
		for _, h := range holes {
			if h.eighth < from || h.eighth >= to {
				continue
			}
			// the box's first note is at the bottom of the strip as you read it
			y := top + rowFirst + float64(h.row)*rowGap
			p.fill(ink)
			p.circle(x+lead+float64(h.eighth-from)*eighthMM, y, 0.95, "f")
		}
		if s+1 < strips {
			xx := x + length - 8
			p.stroke(seal)
			p.width(0.3)
			p.dash(1.2, 1)
			p.line(xx, top, xx, top+stripW)
			p.solid()
			p.turned(xx+4.5, top+stripW/2, 90, func() {
				p.centred(xx+4.5, top+stripW/2, sans, 7, seal, fmt.Sprintf("glue strip %d over this", s+2))
			})
		}
		p.text(x, top-1.5, bold, 8, soft, fmt.Sprintf("strip %d of %d · cut on the box, punch the black dots", s+1, strips))
	}
}
