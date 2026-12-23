package paperwork

import (
	"fmt"
	"math"
	"strings"
	"time"

	"toolbox/core/arrange"
	"toolbox/modules/loopkit/material"
)

// A field guide to the sounds: one sheet, printed one side, folded into an
// eight-page pocket book. Each sound is a creature; its name and habits are
// read off the sound itself.

const leafW, leafH = 297.0 / 4, 210.0 / 2

type species struct {
	name, family      string
	seconds, hits     float64
	low, high, bright float64
	key               string
	env               []float64
	role              arrange.Role
	lines             []string
}

func mean(v []float32) float64 {
	s := 0.0
	for _, x := range v {
		s += float64(x)
	}
	return s / math.Max(1, float64(len(v)))
}

var manners = map[string][]string{
	"quick":  {"Darting", "Chattering", "Skittish", "Restless"},
	"steady": {"Walking", "Patient", "Common", "Banded"},
	"slow":   {"Lone", "Drowsy", "Great", "Long-tailed"},
}

var kindsOf = map[string][]string{
	"deep":    {"Burrower", "Boomer", "Mudfoot"},
	"bright":  {"Glintwing", "Hissock", "Sparkler"},
	"sung":    {"Caller", "Throatling", "Crooner"},
	"held":    {"Drifter", "Mistback", "Hummock"},
	"struck":  {"Clapper", "Knocker", "Drumbill"},
	"tuneful": {"Piper", "Whistler", "Reedling"},
}

func speciesOf(x material.Sound, a material.PCM, bpm float64) species {
	s := species{seconds: float64(a.Len()) / material.Rate, key: x.Track.Key, env: a.Envelope(96), role: x.Role}
	b := x.Track.Body
	s.low, s.high, s.bright = mean(b.Low), mean(b.High), mean(b.Brightness)
	s.hits = float64(len(x.Track.HitsMs)) / math.Max(1, s.seconds*bpm/240)
	pace := "steady"
	switch {
	case s.hits > 7:
		pace = "quick"
	case s.hits < 2.5:
		pace = "slow"
	}
	form := "tuneful"
	switch {
	case x.Role == arrange.RoleLeadVocal || x.Role == arrange.RoleBackingVocal:
		form = "sung"
	case x.Role == arrange.RoleDrums || x.Role == arrange.RoleOneShot:
		form = "struck"
	case x.Role == arrange.RoleBass || s.low > 0.55:
		form = "deep"
	case x.Role == arrange.RoleTexture || s.hits < 2:
		form = "held"
	case s.high > 0.3:
		form = "bright"
	}
	seed := int(b.Seed)
	s.name = manners[pace][seed%len(manners[pace])] + " " + kindsOf[form][(seed/7)%len(kindsOf[form])]
	s.family = fmt.Sprintf("%s, of %s", strings.ToLower(x.Name), strings.ToLower(map[bool]string{true: x.Piece, false: "no fixed home"}[x.Piece != ""]))
	size := fmt.Sprintf("%.1f seconds long", s.seconds)
	habit := "Moves " + map[string]string{"quick": "quickly", "steady": "at a walk", "slow": "slowly"}[pace] + fmt.Sprintf(": about %.0f strikes a bar.", math.Max(1, s.hits))
	where := "Lives in the middle air."
	switch {
	case s.low > 0.55:
		where = "Keeps to the floor, under 200 Hz."
	case s.high > 0.3:
		where = "Heard high up, over 4 kHz."
	}
	voice := "No settled note."
	if s.key != "" {
		voice = "Calls in " + s.key + "."
	}
	s.lines = []string{size + ".", habit, where, voice}
	return s
}

// creature draws a sound as a body: its loudness along the back, mirrored.
func creature(p *page, s species, cx, cy, w, h float64) {
	col := partColour(s.role)
	var top, under [][2]float64
	for i, v := range s.env {
		t := float64(i) / float64(len(s.env)-1)
		taper := math.Pow(math.Sin(math.Pi*(t*0.92+0.04)), 0.6)
		x := cx - w/2 + t*w
		bend := math.Sin(t*math.Pi*2+s.bright*9) * h * 0.14
		top = append(top, [2]float64{x, cy + bend - (0.12+0.88*v)*taper*h/2})
		under = append(under, [2]float64{x, cy + bend + (0.12+0.55*v)*taper*h/2})
	}
	body := append([][2]float64{}, top...)
	for i := len(under) - 1; i >= 0; i-- {
		body = append(body, under[i])
	}
	p.fill(tint(col, 0.28))
	p.poly(body, "f")
	p.stroke(col)
	p.width(0.3)
	p.poly(top, "S")
	p.poly(under, "S")
	// legs, one for each of the loudest moments
	p.width(0.35)
	for i := 6; i < len(s.env)-6; i += 7 {
		if s.env[i] > 0.35 {
			x, y := under[i][0], under[i][1]
			p.line(x, y, x-1.2, y+2+s.env[i]*3)
		}
	}
	head := len(top) - 8
	p.fill(ink)
	p.circle(top[head][0], (top[head][1]+under[head][1])/2-h*0.06, 0.9, "f")
}

// leaf draws one page of the book in its place on the sheet: the top row is
// upside down so that folding turns it the right way up.
func leaf(p *page, n int, draw func(x, y float64)) {
	// page number → column, row
	place := [][2]int{{3, 1}, {3, 0}, {2, 0}, {1, 0}, {0, 0}, {0, 1}, {1, 1}, {2, 1}}
	col, row := place[n][0], place[n][1]
	x, y := float64(col)*leafW, float64(row)*leafH
	if row == 0 {
		p.turned(x+leafW/2, y+leafH/2, 180, func() { draw(x, y) })
		return
	}
	draw(x, y)
}

func drawGuide(d *pdfDoc, o Options, set material.Set, audio []material.PCM) {
	var found []species
	for i, x := range set.Sounds {
		if audio[i].Level() > 0.002 && len(found) < 6 {
			found = append(found, speciesOf(x, audio[i], set.BPM))
		}
	}
	p := d.add(297, 210)
	leaf(p, 0, func(x, y float64) {
		p.fill(rgb{0.16, 0.25, 0.22})
		p.rect(x+4, y+4, leafW-8, leafH-8, "f")
		cream := rgb{0.96, 0.93, 0.85}
		p.centred(x+leafW/2, y+22, italic, 11, cream, "a field guide to")
		lines := wrap(serif, 19, leafW-16, o.Title)
		for i, l := range lines[:min(3, len(lines))] {
			p.centred(x+leafW/2, y+32+float64(i)*8, serif, 19, cream, l)
		}
		if len(found) > 0 {
			creature(p, found[0], x+leafW/2, y+68, leafW-22, 28)
		}
		p.centred(x+leafW/2, y+leafH-12, sans, 8, cream, fmt.Sprintf("%d species observed", len(found)))
	})
	for i := range 6 {
		leaf(p, i+1, func(x, y float64) {
			p.text(x+leafW-9, y+leafH-6, serif, 8, soft, fmt.Sprint(i+2))
			if i >= len(found) {
				p.text(x+7, y+14, italic, 10, soft, "Seen one? Draw it here.")
				p.stroke(faint)
				p.width(0.2)
				for k := range 8 {
					p.line(x+7, y+50+float64(k)*6, x+leafW-7, y+50+float64(k)*6)
				}
				return
			}
			s := found[i]
			p.text(x+7, y+11, serif, 14, ink, clipText(serif, 14, leafW-12, s.name))
			p.text(x+7, y+16.5, italic, 8, soft, clipText(italic, 8, leafW-12, s.family))
			creature(p, s, x+leafW/2, y+40, leafW-16, 30)
			yy := y + 66
			for _, l := range s.lines {
				for _, w := range wrap(sans, 8, leafW-14, l) {
					p.text(x+7, yy, sans, 8, ink, w)
					yy += 3.8
				}
				yy += 1.2
			}
			if len(found) > 1 {
				p.text(x+7, y+leafH-6, italic, 7.5, seal, clipText(italic, 7.5, leafW-20, "often seen with the "+found[(i+1)%len(found)].name))
			}
		})
	}
	leaf(p, 7, func(x, y float64) {
		p.text(x+7, y+14, serif, 13, ink, "Where they were found")
		lines := []string{time.Now().Format("2 January 2006"), fmt.Sprintf("Tempo of the place: %g BPM", math.Round(set.BPM*10)/10)}
		if set.Key != "" {
			lines = append(lines, "Its key: "+set.Key)
		}
		if o.Note != "" {
			lines = append(lines, o.Note)
		}
		yy := y + 23.0
		for _, l := range lines {
			for _, w := range wrap(sans, 9, leafW-14, l) {
				p.text(x+7, yy, sans, 9, ink, w)
				yy += 4.6
			}
		}
		p.text(x+7, y+leafH-20, italic, 8, soft, "Names are earned: pace, height and")
		p.text(x+7, y+leafH-16, italic, 8, soft, "voice are measured from each sound.")
	})
	// folds and the one cut
	p.stroke(faint)
	p.width(0.15)
	p.dash(1, 2)
	for i := 1; i < 4; i++ {
		p.line(float64(i)*leafW, 0, float64(i)*leafW, 210)
	}
	p.line(0, leafH, leafW, leafH)
	p.line(3*leafW, leafH, 297, leafH)
	p.solid()
	p.stroke(seal)
	p.width(0.4)
	p.line(leafW, leafH, 3*leafW, leafH)

	h := d.add(297, 210)
	h.text(30, 30, serif, 26, ink, "Folding your field guide")
	for i, s := range []string{
		"1.  Print page 1 on one side of the paper. (This page is only for reading.)",
		"2.  Fold in half the long way, then open it. Fold in half the short way, then in half again. Open it out: eight rectangles.",
		"3.  Fold in half the short way and cut along the red line, from the folded edge to the middle crease. Open it flat.",
		"4.  Fold in half the long way. Push the two ends together so the cut opens into a diamond, then close it into a cross.",
		"5.  Wrap the pages round so the cover is on the outside. Press the spine.",
	} {
		for k, w := range wrap(sans, 12, 235, s) {
			h.text(30, 48+float64(i)*20+float64(k)*6, sans, 12, ink, w)
		}
	}
}
