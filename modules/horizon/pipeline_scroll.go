package horizon

import (
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
	"math/rand/v2"
	"os"
	"sort"

	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/goitalic"
	"golang.org/x/image/font/gofont/goregular"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"

	"toolbox/core"
	"toolbox/core/arrange"
)

// The piece as one handscroll: every part a mountain range, left to right in
// time, its height the sound that is really playing there.

const (
	scrollW = 4200
	scrollH = 1400
	left    = 150
	right   = 250
)

type rgb struct{ r, g, b float64 }

// pigments are by job: far ranges pale, near ones dark.
var pigments = map[kind]rgb{
	kTexture: {122, 148, 150},
	kBed:     {64, 108, 122},
	kSung:    {176, 62, 44},
	kLead:    {176, 120, 40},
	kBass:    {42, 58, 92},
	kBeat:    {34, 30, 30},
}

// depth orders the ranges back to front, with the height of their foot.
var depth = []struct {
	k    kind
	foot float64 // 0..1 of the sheet
	tall float64
}{
	{kTexture, 0.46, 0.30}, {kBed, 0.55, 0.34}, {kSung, 0.63, 0.34}, {kLead, 0.69, 0.28}, {kBass, 0.77, 0.22}, {kBeat, 0.87, 0.20},
}

type canvas struct{ *image.RGBA }

func (c canvas) blend(x, y int, p rgb, a float64) {
	if x < 0 || y < 0 || x >= c.Rect.Dx() || y >= c.Rect.Dy() || a <= 0 {
		return
	}
	a = math.Min(1, a)
	i := c.PixOffset(x, y)
	// ink darkens the paper, it never lightens it
	for k, v := range [3]float64{p.r, p.g, p.b} {
		old := float64(c.Pix[i+k])
		c.Pix[i+k] = uint8(old + (old*v/255-old)*a*0.35 + (v-old)*a*0.65)
	}
}

// noise is smooth value noise in one dimension.
func noise(seed uint64, x float64) float64 {
	at := func(i int64) float64 {
		h := uint64(i)*0x9E3779B97F4A7C15 ^ seed
		h ^= h >> 31
		h *= 0xBF58476D1CE4E5B9
		h ^= h >> 27
		return float64(h%10000) / 10000
	}
	i := math.Floor(x)
	t := x - i
	t = t * t * (3 - 2*t)
	return at(int64(i))*(1-t) + at(int64(i)+1)*t
}

func face(ttf []byte, size float64) font.Face {
	f, err := opentype.Parse(ttf)
	if err != nil {
		panic(err) // the Go fonts are built in
	}
	out, err := opentype.NewFace(f, &opentype.FaceOptions{Size: size, DPI: 72, Hinting: font.HintingNone})
	if err != nil {
		panic(err)
	}
	return out
}

func text(c canvas, f font.Face, x, y int, p rgb, s string) int {
	d := font.Drawer{Dst: c.RGBA, Src: image.NewUniform(color.RGBA{uint8(p.r), uint8(p.g), uint8(p.b), 255}), Face: f, Dot: fixed.P(x, y)}
	d.DrawString(s)
	return d.Dot.X.Round()
}

// loudAt is how loud a part is at a source position in bars.
func loudAt(t *arrange.Track, bars, pos float64) float64 {
	if t == nil || len(t.Body.Envelope) == 0 || bars <= 0 {
		return 0.5
	}
	i := int(pos / bars * float64(len(t.Body.Envelope)))
	return float64(t.Body.Envelope[max(0, min(len(t.Body.Envelope)-1, i))])
}

// writeScroll paints the document's active path to a PNG.
func writeScroll(path, title string, d Document, by map[string]*arrange.Track) error {
	img := canvas{image.NewRGBA(image.Rect(0, 0, scrollW, scrollH))}
	rng := rand.New(rand.NewPCG(uint64(d.Seed), 7))
	seed := uint64(d.Seed) * 2654435761
	// paper
	for y := range scrollH {
		for x := range scrollW {
			g := (noise(seed, float64(x)/90+float64(y)/37)-0.5)*7 + (rng.Float64()-0.5)*7
			i := img.PixOffset(x, y)
			img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = uint8(239+g), uint8(231+g), uint8(214+g*0.8), 255
		}
	}
	// a pale sun where the loved moment is, else two thirds along
	score := ScoreOf(&d)
	bars := math.Max(1, score.Bars)
	plot := float64(scrollW - left - right)
	xOf := func(bar float64) float64 { return left + bar/bars*plot }
	sunAt := bars * 0.66
	for _, s := range score.Sections {
		if s.Name == "Drop" || s.Name == "Hook, everything" || s.Name == "The gold bit" {
			sunAt = s.Bar + s.Bars/2
			break
		}
	}
	sx, sy := xOf(sunAt), 250.0
	for y := int(sy) - 120; y <= int(sy)+120; y++ {
		for x := int(sx) - 120; x <= int(sx)+120; x++ {
			r := math.Hypot(float64(x)-sx, float64(y)-sy)
			if r < 112 {
				img.blend(x, y, rgb{196, 84, 52}, 0.55*math.Min(1, (112-r)/6)*(0.75+0.25*noise(seed+9, float64(x+y)/19)))
			}
		}
	}

	parts := map[string]Part{}
	for _, p := range d.Parts {
		parts[p.ID] = p
	}
	type label struct {
		x, y int
		name string
		p    rgb
	}
	var labels []label
	for _, lv := range depth {
		nth := 0
		for _, p := range d.Parts {
			if kindOf(p) != lv.k {
				continue
			}
			var blocks []arrange.Block
			for _, b := range score.Blocks {
				if b.Source == p.ID && !b.Muted {
					blocks = append(blocks, b)
				}
			}
			if len(blocks) == 0 {
				continue
			}
			sort.SliceStable(blocks, func(i, j int) bool { return blocks[i].Bar < blocks[j].Bar })
			height := make([]float64, scrollW)
			for _, b := range blocks {
				span := p.Bars - b.Offset
				if b.LoopBars > 0 {
					span = b.LoopBars
				}
				span = math.Max(0.5, span)
				level := math.Min(1.1, math.Pow(10, b.GainDB/40))
				for x := int(xOf(b.Bar)); x < int(xOf(b.Bar+b.Bars)) && x < scrollW; x++ {
					into := (float64(x) - xOf(b.Bar)) / plot * bars
					pos := b.Offset + math.Mod(into, span)
					v := (0.25 + 0.75*loudAt(by[p.ID], p.Bars, pos)) * level
					if x >= 0 {
						height[x] = math.Max(height[x], v)
					}
				}
			}
			// smooth into ranges
			smooth := make([]float64, scrollW)
			const r = 22
			sum := 0.0
			for x := -r; x < scrollW; x++ {
				if x+r < scrollW {
					sum += height[x+r]
				}
				if x-r-1 >= 0 {
					sum -= height[x-r-1]
				}
				if x >= 0 {
					smooth[x] = math.Max(0, sum/(2*r+1))
				}
			}
			foot := (lv.foot + float64(nth)*0.022) * scrollH
			tall := lv.tall * scrollH
			pig := pigments[lv.k]
			ns := seed + uint64(lv.k)*31 + uint64(nth)*1009
			first := -1
			for x := left - 20; x < scrollW-right+20; x++ {
				v := smooth[max(0, min(scrollW-1, x))]
				if v < 0.015 {
					continue
				}
				if first < 0 {
					first = x
				}
				crag := 0.72 + 0.56*noise(ns, float64(x)/170) + 0.22*(noise(ns+1, float64(x)/41)-0.5) + 0.07*(noise(ns+2, float64(x)/9)-0.5)
				h := tall * v * crag * math.Min(1, v*5)
				top := foot - h
				for y := int(top) - 2; y < int(foot)+90; y++ {
					t := (float64(y) - top) / math.Max(40, h+90)
					edge := math.Max(0, math.Min(1, float64(y)-top+1))
					a := 0.82 * math.Pow(math.Max(0, 1-t), 1.6) * edge
					a *= 0.8 + 0.4*noise(ns+3, float64(x)/13+float64(y)/29)
					if dy := float64(y) - top; dy >= 0 && dy < 3+5*noise(ns+4, float64(x)/60) {
						a = math.Max(a, 0.92*(0.6+0.4*noise(ns+5, float64(x)/23))) // the brush line
					}
					img.blend(x, y, pig, a)
				}
			}
			if first >= 0 {
				labels = append(labels, label{max(left, first) + 8, int(foot) - 6, p.Name, pig})
			}
			nth++
		}
	}

	ink := rgb{30, 26, 24}
	small := face(goitalic.TTF, 30)
	for _, l := range labels {
		w := font.MeasureString(small, l.name).Round()
		draw.Draw(img, image.Rect(l.x-6, l.y-27, l.x+w+6, l.y+8), image.NewUniform(color.NRGBA{239, 231, 214, 215}), image.Point{}, draw.Over)
		text(img, small, l.x, l.y, l.p, l.name)
	}
	// sections and bars along the foot
	sf := face(goregular.TTF, 30)
	base := scrollH - 90
	for x := left; x < scrollW-right; x++ {
		img.blend(x, base+int(2*noise(seed+77, float64(x)/50)), ink, 0.7)
	}
	nextFree := 0
	for _, s := range score.Sections {
		x := int(xOf(s.Bar))
		for y := base - 14; y < base+14; y++ {
			img.blend(x, y, ink, 0.8)
			img.blend(x+1, y, ink, 0.5)
		}
		row := base + 44
		if x < nextFree {
			row = base + 76
		}
		end := text(img, sf, x, row, ink, fmt.Sprintf("%s · %d", s.Name, int(s.Bar)+1))
		if row == base+44 {
			nextFree = end + 16
		}
	}
	big := face(goregular.TTF, 76)
	mid := face(goitalic.TTF, 34)
	text(img, big, left, 120, ink, title)
	info := fmt.Sprintf("%g BPM", math.Round(d.TempoBPM*10)/10)
	if d.Key != "" {
		info += " · " + d.Key
	}
	sec := int(bars * 240 / d.TempoBPM)
	info += fmt.Sprintf(" · %g bars · %d:%02d", bars, sec/60, sec%60)
	text(img, mid, left, 172, rgb{110, 96, 84}, info)
	// the seal
	seal := image.Rect(scrollW-216, scrollH-340, scrollW-80, scrollH-216)
	for y := seal.Min.Y; y < seal.Max.Y; y++ {
		for x := seal.Min.X; x < seal.Max.X; x++ {
			if noise(seed+5, float64(x)/3+float64(y)*1.7) > 0.12 {
				img.blend(x, y, rgb{178, 42, 30}, 0.92)
			}
		}
	}
	sealFace := face(goregular.TTF, 38)
	for i, w := range []string{"TOOL", "BOX"} {
		x := seal.Min.X + (seal.Dx()-font.MeasureString(sealFace, w).Round())/2
		text(img, sealFace, x, seal.Min.Y+55+i*44, rgb{240, 228, 210}, w)
	}

	f, err := os.Create(path)
	if err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save the picture").WithCause(err)
	}
	if err := png.Encode(f, img.RGBA); err != nil {
		_ = f.Close()
		return core.Errorf(core.CodeInternal, "Couldn't save the picture").WithCause(err)
	}
	return f.Close()
}
