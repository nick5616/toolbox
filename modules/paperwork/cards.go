package paperwork

import (
	"fmt"
	"math"
	"strconv"
	"strings"

	"toolbox/core/arrange"
	"toolbox/modules/loopkit/material"
)

// Arrangement solitaire: one card per loop, numbered as the living page numbers
// them, and the rules.

const cardW, cardH = 63.0, 88.0

// suit draws the mark of a part: the same five the page uses.
func suit(p *page, r arrange.Role, cx, cy, s float64) {
	p.fill(partColour(r))
	switch r {
	case arrange.RoleDrums, arrange.RoleOneShot, arrange.RoleFX:
		p.poly([][2]float64{{cx, cy - s}, {cx - s, cy + s*0.8}, {cx + s, cy + s*0.8}}, "f")
	case arrange.RoleBass:
		p.circle(cx, cy, s*0.9, "f")
	case arrange.RoleLeadVocal, arrange.RoleBackingVocal:
		p.poly([][2]float64{{cx, cy - s}, {cx + s*0.8, cy}, {cx, cy + s}, {cx - s*0.8, cy}}, "f")
	case arrange.RoleLead:
		var pts [][2]float64
		for i := range 8 {
			a := float64(i) / 8 * 2 * math.Pi
			d := s * 1.15
			if i%2 == 1 {
				d = s * 0.35
			}
			pts = append(pts, [2]float64{cx + math.Sin(a)*d, cy - math.Cos(a)*d})
		}
		p.poly(pts, "f")
	default:
		p.rect(cx-s*0.8, cy-s*0.8, s*1.6, s*1.6, "f")
	}
}

func suitWord(r arrange.Role) string {
	switch r {
	case arrange.RoleDrums, arrange.RoleOneShot, arrange.RoleFX:
		return "drums"
	case arrange.RoleBass:
		return "bass"
	case arrange.RoleLeadVocal, arrange.RoleBackingVocal:
		return "voice"
	case arrange.RoleLead:
		return "lead"
	}
	return "chords"
}

type card struct {
	number int
	role   arrange.Role
	env    []float64
	title  string
}

func cardsOf(set material.Set, audio []material.PCM) []card {
	var out []card
	for i, x := range set.Sounds {
		c := card{number: len(out) + 1, role: x.Role, env: audio[i].Envelope(72), title: x.Piece}
		if f := strings.Fields(x.Name); len(f) > 1 {
			if n, err := strconv.Atoi(f[0]); err == nil {
				c.number = n
			}
		}
		if c.title == "" {
			c.title = x.Name
		}
		out = append(out, c)
	}
	return out
}

// face is one card: a corner mark, the number and the sound drawn as a ring.
func face(p *page, c card, x, y float64, title, key string, bpm float64) {
	col := partColour(c.role)
	p.fill(rgb{0.985, 0.97, 0.935})
	p.rect(x, y, cardW, cardH, "f")
	p.stroke(faint)
	p.width(0.2)
	p.rect(x, y, cardW, cardH, "S")
	p.stroke(col)
	p.width(0.7)
	p.rect(x+3, y+3, cardW-6, cardH-6, "S")
	p.text(x+6, y+14, serif, 26, col, fmt.Sprint(c.number))
	suit(p, c.role, x+cardW-10, y+10, 3.2)
	cx, cy := x+cardW/2, y+43.0
	for i, v := range c.env {
		a := float64(i)/float64(len(c.env))*2*math.Pi - math.Pi/2
		r0 := 9.0
		r1 := r0 + 1 + v*13
		p.stroke(col)
		p.width(0.6)
		p.line(cx+math.Cos(a)*r0, cy+math.Sin(a)*r0, cx+math.Cos(a)*r1, cy+math.Sin(a)*r1)
	}
	suit(p, c.role, cx, cy, 3.4)
	p.centred(cx, y+72, serif, 15, ink, suitWord(c.role))
	p.centred(cx, y+77.5, italic, 8, soft, clipText(italic, 8, cardW-10, title))
	info := fmt.Sprintf("%g BPM", math.Round(bpm*10)/10)
	if key != "" {
		info += " · " + key
	}
	p.centred(cx, y+82, sans, 7, soft, info)
}

var rules = []struct{ head, body string }{
	{"The table", "Eight spaces in a row. Each space is one phrase of four bars. The row, read left to right, is your song."},
	{"The deal", "Shuffle. Turn three cards face up: that is your hand. The rest is the stock."},
	{"A turn", "Play one card from your hand into any space, then draw back up to three. A space holds one card of each suit at most."},
	{"The craft", "▲ drums carry: no more than two spaces in a row without them. ● bass never plays in the first space. ◆ voice never plays in the last. No space may hold the same five cards as its neighbour."},
	{"Stuck", "If nothing in your hand fits, put one card under the stock and draw another. You may do this four times."},
	{"Winning", "Every space filled, at least one space with three cards or more, and one breathing space with only one."},
	{"Then hear it", "Open the living page that came with these cards, tap the same numbers into its eight phrases and press Play my row."},
}

func drawCards(d *pdfDoc, o Options, set material.Set, audio []material.PCM) {
	cards := cardsOf(set, audio)
	const x0, y0 = (210 - 3*cardW) / 2, (297 - 3*cardH) / 2
	var p *page
	for i, c := range cards {
		if i%9 == 0 {
			p = d.add(210, 297)
			p.centred(105, 10, sans, 8, soft, "cut along the lines · print on card if you can")
		}
		face(p, c, x0+float64(i%3)*cardW, y0+float64(i/3%3)*cardH, o.Title, set.Key, set.BPM)
	}
	p = d.add(210, 297)
	p.text(25, 30, serif, 30, ink, "Arrangement Solitaire")
	p.text(25, 39, italic, 12, soft, clipText(italic, 12, 160, fmt.Sprintf("%d cards cut from %s", len(cards), o.Title)))
	y := 55.0
	for _, r := range rules {
		p.text(25, y, bold, 12, seal, r.head)
		y += 6
		for _, line := range wrap(sans, 11, 150, strings.NewReplacer("▲", "Triangle:", "●", "Circle:", "◆", "Diamond:").Replace(r.body)) {
			p.text(25, y, sans, 11, ink, line)
			y += 5.5
		}
		y += 5
	}
	// the key to the suits, drawn
	x := 25.0
	for _, r := range []arrange.Role{arrange.RoleDrums, arrange.RoleBass, arrange.RoleLeadVocal, arrange.RoleLead, arrange.RoleMusic} {
		suit(p, r, x+2, y+2, 2.5)
		p.text(x+7, y+3.5, sans, 10, ink, suitWord(r))
		x += 32
	}
}
