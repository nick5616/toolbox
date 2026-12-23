package paperwork

import (
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/modules/loopkit/material"
)

// The record sleeve and the postcard: a picture the earlier steps made on the
// front, what is known about the music on the back.

// art loads a picture, cropped to the shape wanted and no bigger than maxW wide.
func art(path string, aspect float64, maxW int) (image.Image, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, core.Errorf(core.CodeNotFound, "The picture has gone: %s", filepath.Base(path))
	}
	defer f.Close()
	src, err := png.Decode(f)
	if err != nil {
		return nil, core.ValidationError(filepath.Base(path)+" isn't a picture I can read", nil)
	}
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	cw, ch := w, int(float64(w)/aspect)
	if ch > h {
		cw, ch = int(float64(h)*aspect), h
	}
	x0, y0 := b.Min.X+(w-cw)/2, b.Min.Y+(h-ch)/2
	k := max(1, int(math.Ceil(float64(cw)/float64(maxW))))
	out := image.NewNRGBA(image.Rect(0, 0, cw/k, ch/k))
	for y := range ch / k {
		for x := range cw / k {
			var r, g, bl, n uint32
			for j := range k {
				for i := range k {
					cr, cg, cb, _ := src.At(x0+x*k+i, y0+y*k+j).RGBA()
					r, g, bl, n = r+cr>>8, g+cg>>8, bl+cb>>8, n+1
				}
			}
			out.SetNRGBA(x, y, color.NRGBA{uint8(r / n), uint8(g / n), uint8(bl / n), 255})
		}
	}
	return out, nil
}

// front is the picture, or when there is none, one drawn from the sounds.
func front(d *pdfDoc, p *page, set material.Set, audio []material.PCM, x, y, w, h float64) error {
	if len(set.Pictures) > 0 {
		img, err := art(set.Pictures[0], w/h, int(w*10))
		if err != nil {
			return err
		}
		d.picture(p, img, x, y, w, h)
		return nil
	}
	p.fill(rgb{0.945, 0.915, 0.855})
	p.rect(x, y, w, h, "f")
	for i, a := range audio {
		env := a.Envelope(90)
		base := y + h*0.3 + float64(i+1)*h*0.62/float64(len(audio))
		pts := [][2]float64{{x, base}}
		for k, v := range env {
			pts = append(pts, [2]float64{x + float64(k)/89*w, base - v*h*0.28})
		}
		pts = append(pts, [2]float64{x + w, base})
		p.fill(tint(partColour(set.Sounds[i].Role), 0.7))
		p.poly(pts, "f")
	}
	p.fill(seal)
	p.circle(x+w*0.76, y+h*0.2, h*0.09, "f")
	return nil
}

// linerNotes are true things about the music, from its sheet.
func linerNotes(set material.Set) []string {
	var out []string
	if len(set.Sheets) > 0 {
		sh := set.Sheets[0]
		out = append(out, sh.Notes...)
		var made []string
		for _, s := range sh.Sources {
			if !slices.Contains(made, s.Name) {
				made = append(made, s.Name)
			}
		}
		if len(made) > 0 {
			out = append(out, "Made from: "+strings.Join(made, ", ")+".")
		}
		var parts []string
		for _, s := range sh.Sections {
			parts = append(parts, fmt.Sprintf("%s (bar %g)", s.Name, math.Round(s.From)))
		}
		if len(parts) > 0 {
			out = append(out, "It goes: "+strings.Join(parts, ", ")+".")
		}
		return out
	}
	var names []string
	for _, x := range set.Sounds {
		names = append(names, x.Name)
	}
	if len(names) > 0 {
		out = append(out, "Made from: "+strings.Join(names, ", ")+".")
	}
	return out
}

func factsLine(set material.Set) string {
	s := fmt.Sprintf("%g BPM", math.Round(set.BPM*10)/10)
	if set.Key != "" {
		s += " · " + set.Key
	}
	if len(set.Sheets) > 0 && set.Sheets[0].Seconds > 0 {
		v := int(set.Sheets[0].Seconds)
		s += fmt.Sprintf(" · %d:%02d", v/60, v%60)
	}
	return s
}

func paragraph(p *page, x, y, w, bottom float64, font int, size float64, c rgb, list []string) float64 {
	lead := size * 0.46
	for _, t := range list {
		for _, l := range wrap(font, size, w, t) {
			if y > bottom {
				return y
			}
			p.text(x, y, font, size, c, l)
			y += lead
		}
		y += lead * 0.6
	}
	return y
}

func drawSleeve(d *pdfDoc, o Options, set material.Set, audio []material.PCM) error {
	const s, x, y = 125.0, (210 - 125.0) / 2, 18.0
	p := d.add(210, 297)
	p.centred(105, 10, sans, 8, soft, "cut the outline · fold the dashed lines · glue the two side tabs behind the front")
	if err := front(d, p, set, audio, x, y, s, s); err != nil {
		return err
	}
	if len(set.Pictures) == 0 { // a made picture carries its own title
		p.fill(rgb{0.985, 0.97, 0.935})
		p.rect(x+6, y+s-27, s-12, 21, "f")
		p.text(x+11, y+s-17, serif, 19, ink, clipText(serif, 19, s-22, o.Title))
		p.text(x+11, y+s-10, italic, 9, soft, factsLine(set))
	}

	// the back is printed upside down: folding brings it upright
	by := y + s
	p.turned(105, by+s/2, 180, func() {
		p.text(x+10, by+15, serif, 16, ink, clipText(serif, 16, s-20, o.Title))
		p.text(x+10, by+22, italic, 9, soft, factsLine(set))
		p.stroke(seal)
		p.width(0.5)
		p.line(x+10, by+26, x+s-10, by+26)
		list := linerNotes(set)
		if o.Note != "" {
			list = append([]string{o.Note}, list...)
		}
		paragraph(p, x+10, by+34, s-20, by+s-18, sans, 9, ink, list)
		p.text(x+10, by+s-8, italic, 8, soft, "Pressed once, "+time.Now().Format("2 January 2006")+". No. 1 of 1.")
	})
	// outline: the front and back squares with a tab down each side of the back
	p.stroke(ink)
	p.width(0.25)
	p.poly([][2]float64{{x, y}, {x + s, y}, {x + s, by}, {x + s + 14, by + 6}, {x + s + 14, by + s - 6}, {x + s, by + s}, {x, by + s}, {x - 14, by + s - 6}, {x - 14, by + 6}, {x, by}, {x, y}}, "S")
	p.dash(2, 1.5)
	p.line(x, by, x+s, by)
	p.line(x, by, x, by+s)
	p.line(x+s, by, x+s, by+s)
	p.solid()
	p.turned(x-7, by+s/2, 90, func() { p.centred(x-7, by+s/2+1, sans, 7, faint, "glue") })
	p.turned(x+s+7, by+s/2, -90, func() { p.centred(x+s+7, by+s/2+1, sans, 7, faint, "glue") })
	return nil
}

func drawPostcard(d *pdfDoc, o Options, set material.Set, audio []material.PCM) error {
	const w, h, x = 148.0, 105.0, (210 - 148.0) / 2
	ys := []float64{33, 33 + h + 18}
	f := d.add(210, 297)
	f.centred(105, 16, sans, 8, soft, "two cards: print both pages back to back (flip on the long edge) and cut")
	for _, y := range ys {
		f.fill(rgb{0.975, 0.955, 0.915})
		f.rect(x, y, w, h, "f")
		// the whole scroll, not a slice of it: three times as wide as it is tall
		ph := h - 24
		if len(set.Pictures) > 0 {
			ph = (w - 10) / 3
		}
		if err := front(d, f, set, audio, x+5, y+5+(h-24-ph)/2, w-10, ph); err != nil {
			return err
		}
		f.text(x+6, y+h-10, serif, 17, ink, clipText(serif, 17, w-30, o.Title))
		f.text(x+6, y+h-4.5, italic, 8, soft, time.Now().Format("2 January 2006")+" · "+factsLine(set))
		f.fill(seal)
		f.rect(x+w-17, y+h-16, 11, 11, "f")
		f.centred(x+w-11.5, y+h-11, bold, 6, rgb{1, 0.97, 0.92}, "TOOL")
		f.centred(x+w-11.5, y+h-7.5, bold, 6, rgb{1, 0.97, 0.92}, "BOX")
		f.stroke(faint)
		f.width(0.2)
		f.rect(x, y, w, h, "S")
	}
	b := d.add(210, 297)
	for _, y := range ys {
		b.stroke(faint)
		b.width(0.2)
		b.rect(x, y, w, h, "S")
		b.line(x+w*0.56, y+10, x+w*0.56, y+h-10)
		b.text(x+7, y+11, serif, 13, seal, "What came back tonight")
		list := linerNotes(set)
		if o.Note != "" {
			list = append([]string{o.Note}, list...)
		}
		paragraph(b, x+7, y+19, w*0.56-12, y+h-8, sans, 8, ink, list)
		b.stroke(soft)
		b.width(0.25)
		b.rect(x+w-24, y+7, 17, 21, "S")
		b.centred(x+w-15.5, y+18, italic, 7, soft, "stamp")
		if o.To != "" {
			b.text(x+w*0.6, y+52, italic, 12, ink, clipText(italic, 12, w*0.36, o.To))
		}
		for i := range 4 {
			yy := y + 55 + float64(i)*11
			b.line(x+w*0.6, yy, x+w-7, yy)
		}
	}
	return nil
}
