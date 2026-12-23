package paperwork

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"toolbox/core/arrange"
	"toolbox/modules/loopkit/material"
)

// "How it works": an exploded view of a track. One ridge per part, bar by bar,
// with where each comes in and goes, the chords, and a portrait of each part's
// rhythm. Everything on it is measured from the sounds.

const slicesPerBar = 4

type part struct {
	name  string
	role  arrange.Role
	level []float64 // per slice, 0..1 of this part's loudest
	on    []bool    // per bar
	gait  []float32
	track *arrange.Track
}

func partColour(r arrange.Role) rgb {
	switch r {
	case arrange.RoleDrums, arrange.RoleOneShot, arrange.RoleFX:
		return rgb{0.17, 0.15, 0.14}
	case arrange.RoleBass:
		return rgb{0.16, 0.23, 0.36}
	case arrange.RoleLeadVocal, arrange.RoleBackingVocal:
		return rgb{0.69, 0.24, 0.17}
	case arrange.RoleLead:
		return rgb{0.69, 0.47, 0.16}
	}
	return rgb{0.25, 0.44, 0.48}
}

func tint(c rgb, k float64) rgb {
	return rgb{1 - (1-c.r)*k, 1 - (1-c.g)*k, 1 - (1-c.b)*k}
}

// measure reads each part bar by bar, from the first downbeat.
func measure(sounds []material.Sound, audio []material.PCM, bpm float64) ([]part, int, float64) {
	first := 0.0
	for _, x := range sounds {
		if x.Track != nil && x.Track.Grid.FirstMs > 0 {
			first = x.Track.Grid.FirstMs / 1000 * material.Rate
			break
		}
	}
	bar := material.BarFrames(bpm)
	longest := 0
	for _, a := range audio {
		longest = max(longest, a.Len())
	}
	bars := max(1, min(400, int(math.Ceil((float64(longest)-first)/bar-0.1))))
	parts := make([]part, len(sounds))
	for i, x := range sounds {
		p := part{name: x.Name, role: x.Role, level: make([]float64, bars*slicesPerBar), on: make([]bool, bars), track: x.Track}
		if x.Track != nil {
			p.gait = x.Track.Body.Gait
		}
		top := 0.0
		for k := range p.level {
			a := int(first + float64(k)*bar/slicesPerBar)
			b := int(first + float64(k+1)*bar/slicesPerBar)
			s, n := 0.0, 0
			for j := max(a, 0); j < b && j < audio[i].Len(); j += 3 {
				s += audio[i][0][j]*audio[i][0][j] + audio[i][1][j]*audio[i][1][j]
				n += 2
			}
			p.level[k] = math.Sqrt(s / math.Max(1, float64(n)))
			top = math.Max(top, p.level[k])
		}
		if top > 0 {
			for k := range p.level {
				p.level[k] /= top
			}
		}
		for b := range bars {
			m := 0.0
			for _, v := range p.level[b*slicesPerBar : (b+1)*slicesPerBar] {
				m = math.Max(m, v)
			}
			p.on[b] = m > 0.12
		}
		parts[i] = p
	}
	order := []arrange.Role{arrange.RoleLeadVocal, arrange.RoleBackingVocal, arrange.RoleLead, arrange.RoleMusic, arrange.RoleTexture, arrange.RoleBass, arrange.RoleDrums}
	rank := func(r arrange.Role) int {
		if i := slices.Index(order, r); i >= 0 {
			return i
		}
		return len(order)
	}
	slices.SortStableFunc(parts, func(a, b part) int { return rank(a.role) - rank(b.role) })
	return parts, bars, first / material.Rate * 1000
}

type section struct {
	name string
	from int
}

// sectionsOf takes the sheet's sections, else marks where the set of playing
// parts changes.
func sectionsOf(set material.Set, parts []part, bars int) []section {
	var out []section
	if len(set.Sheets) > 0 {
		for _, s := range set.Sheets[0].Sections {
			if from := int(math.Round(s.From)) - 1; from >= 0 && from < bars {
				out = append(out, section{s.Name, from})
			}
		}
	}
	if len(out) > 0 {
		return out
	}
	who := func(b int) string {
		var s strings.Builder
		for _, p := range parts {
			if p.on[b] {
				s.WriteString("x")
			} else {
				s.WriteString(".")
			}
		}
		return s.String()
	}
	last, at := "", -8
	for b := range bars {
		if w := who(b); w != last && b-at >= 4 {
			out = append(out, section{string(rune('A' + len(out)%26)), b})
			last, at = w, b
		}
	}
	return out
}

// chordsBy is one chord per `step` bars from the harmony part.
func chordsBy(parts []part, bars, step int, bpm, firstMs float64) []string {
	var t *arrange.Track
	for _, p := range parts {
		if p.track == nil || len(p.track.Chords) == 0 || p.role == arrange.RoleDrums {
			continue
		}
		if t == nil || p.role == arrange.RoleMusic || p.role == arrange.RoleTexture {
			t = p.track
		}
	}
	if t == nil {
		return nil
	}
	var out []string
	for b := 0; b < bars; b += step {
		count := map[string]int{}
		best := ""
		for beat := b * 4; beat < (b+step)*4 && beat < len(t.Chords); beat++ {
			c := t.Chords[beat]
			if c == "" {
				continue
			}
			count[c]++
			if count[c] > count[best] {
				best = c
			}
		}
		out = append(out, best)
	}
	return out
}

// portrait draws a part's rhythm as a sixteen-spoke wheel.
func portrait(p *page, cx, cy, r float64, gait []float32, c rgb) {
	p.stroke(faint)
	p.width(0.2)
	p.circle(cx, cy, r, "S")
	top := float32(0)
	for _, v := range gait {
		top = max(top, v)
	}
	if top <= 0 {
		return
	}
	var pts [][2]float64
	for i := range 16 {
		v := 0.0
		if i < len(gait) {
			v = float64(gait[i] / top)
		}
		a := float64(i)/16*2*math.Pi - math.Pi/2
		d := r * (0.18 + 0.82*v)
		pts = append(pts, [2]float64{cx + math.Cos(a)*d, cy + math.Sin(a)*d})
	}
	p.fill(tint(c, 0.75))
	p.poly(pts, "f")
}

func drawMap(d *pdfDoc, o Options, set material.Set, audio []material.PCM) {
	parts, bars, firstMs := measure(set.Sounds, audio, set.BPM)
	p := d.add(420, 297)
	p.fill(rgb{0.975, 0.955, 0.915})
	p.rect(0, 0, 420, 297, "f")
	p.text(20, 27, serif, 42, ink, clipText(serif, 42, 290, o.Title))
	p.text(20, 36, italic, 14, soft, "an exploded view: how it works, measured bar by bar")
	facts := []string{fmt.Sprintf("%g BPM", math.Round(set.BPM*10)/10), set.Key, fmt.Sprintf("%d bars", bars), fmt.Sprintf("%d:%02d", int(float64(bars)*240/set.BPM)/60, int(float64(bars)*240/set.BPM)%60), fmt.Sprintf("%d parts", len(parts))}
	x := 400.0
	for i := len(facts) - 1; i >= 0; i-- {
		if facts[i] == "" {
			continue
		}
		x -= textWidth(bold, 15, facts[i])
		p.text(x, 27, bold, 15, ink, facts[i])
		x -= 9
	}
	p.stroke(ink)
	p.width(0.7)
	p.line(20, 42, 400, 42)

	const left, right = 72.0, 400.0
	const top, bottom = 62.0, 250.0
	bw := (right - left) / float64(bars)
	at := func(bar float64) float64 { return left + bar*bw }
	rowH := (bottom - top) / float64(max(1, len(parts)))

	secs := sectionsOf(set, parts, bars)
	lastLabel := 0.0
	row := 0
	for i, s := range secs {
		end := bars
		if i+1 < len(secs) {
			end = secs[i+1].from
		}
		if i%2 == 0 {
			p.fill(rgb{0.945, 0.915, 0.86})
			p.rect(at(float64(s.from)), top-4, float64(end-s.from)*bw, bottom-top+4, "f")
		}
		if at(float64(s.from)) < lastLabel {
			row = 1 - row
		} else {
			row = 0
		}
		p.text(at(float64(s.from))+1, 49+float64(row)*5, bold, 9, ink, s.name)
		lastLabel = at(float64(s.from)) + textWidth(bold, 9, s.name) + 3
	}
	step := 4
	for bw*float64(step) < 9 {
		step *= 2
	}
	p.stroke(faint)
	p.width(0.15)
	for b := 0; b <= bars; b += step {
		p.line(at(float64(b)), bottom, at(float64(b)), bottom+2)
		if b < bars {
			p.text(at(float64(b)), bottom+6, sans, 7.5, soft, fmt.Sprint(b+1))
		}
	}
	p.line(left, bottom, right, bottom)

	for i, pt := range parts {
		c := partColour(pt.role)
		base := top + float64(i+1)*rowH - rowH*0.12
		amp := rowH * 0.78
		pts := [][2]float64{{left, base}}
		for k, v := range pt.level {
			x := at((float64(k) + 0.5) / slicesPerBar)
			pts = append(pts, [2]float64{x, base - math.Pow(v, 1.25)*amp})
		}
		pts = append(pts, [2]float64{right, base})
		p.fill(tint(c, 0.82))
		p.poly(pts, "f")
		p.stroke(c)
		p.width(0.35)
		p.poly(pts[1:len(pts)-1], "S")
		p.width(0.2)
		p.line(left, base, right, base)
		// where it comes in (solid) and goes (hollow)
		was := false
		for b := 0; b <= bars; b++ {
			on := b < bars && pt.on[b]
			if on == was {
				continue
			}
			was = on
			x, y := at(float64(b)), base+1.2
			p.fill(seal)
			p.stroke(seal)
			p.width(0.3)
			tri := [][2]float64{{x, y}, {x - 1.6, y + 2.8}, {x + 1.6, y + 2.8}}
			if on {
				p.poly(tri, "f")
			} else {
				p.poly(append(tri, tri[0]), "S")
			}
		}
		rr := math.Min(9, rowH*0.36)
		portrait(p, 31, base-amp*0.42, rr, pt.gait, c)
		p.text(43, base-amp*0.42, bold, 11, c, clipText(bold, 11, 27, pt.name))
		played := 0
		for _, on := range pt.on {
			if on {
				played++
			}
		}
		p.text(43, base-amp*0.42+5, sans, 7.5, soft, fmt.Sprintf("in %d of %d bars", played, bars))
	}

	if chords := chordsBy(parts, bars, step, set.BPM, firstMs); len(chords) > 0 {
		p.text(20, bottom+13, italic, 10, soft, "chords")
		for i, c := range chords {
			p.text(at(float64(i*step))+0.5, bottom+13, serif, 10, ink, clipText(serif, 10, bw*float64(step)-1, c))
		}
	}
	p.stroke(ink)
	p.width(0.3)
	p.line(20, 272, 400, 272)
	p.fill(seal)
	p.poly([][2]float64{{21, 279}, {19.4, 281.8}, {22.6, 281.8}}, "f")
	p.text(25, 282, sans, 9, ink, "a part comes in")
	p.stroke(seal)
	p.poly([][2]float64{{61, 279}, {59.4, 281.8}, {62.6, 281.8}, {61, 279}}, "S")
	p.text(65, 282, sans, 9, ink, "it leaves")
	p.text(95, 282, sans, 9, ink, "Ridge height is loudness. The wheel is one bar of that part's rhythm: sixteen spokes, clockwise from the top.")
	p.fill(seal)
	p.rect(384, 277, 14, 14, "f")
	p.centred(391, 283, bold, 7, rgb{1, 0.97, 0.92}, "TOOL")
	p.centred(391, 288, bold, 7, rgb{1, 0.97, 0.92}, "BOX")
}
