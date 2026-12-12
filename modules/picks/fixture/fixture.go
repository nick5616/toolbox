// Package fixture writes synthetic shoots for Picks Rounds: JPEGs in sets
// that each have their own colour theme and a big drawn number per photo,
// 3:2 and 2:3 mixed, some stored rotated with an EXIF orientation tag. Pure
// Go, never real photos. It must not import modules/picks.
package fixture

import (
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"math"
	"math/rand"
	"os"
	"path/filepath"

	"toolbox/core/par"
)

// Spec says what to write.
type Spec struct {
	N        int   // photos (default 1300)
	Sets     int   // sets with their own colour theme (default 32)
	Seed     int64 // default 1
	LongSide int   // pixels of the long side (default 1200)
}

// Photo describes one written file.
type Photo struct {
	Path   string
	Set    int
	Orient int // EXIF orientation written (1 = none)
	W, H   int // the displayed size (orientation applied)
}

func (s *Spec) defaults() {
	if s.N <= 0 {
		s.N = 1300
	}
	if s.Sets <= 0 {
		s.Sets = 32
	}
	s.Sets = min(s.Sets, s.N)
	if s.Seed == 0 {
		s.Seed = 1
	}
	if s.LongSide <= 0 {
		s.LongSide = 1200
	}
}

// Write writes the photos into dir (DSC0xxxx.JPG in shooting order).
func Write(dir string, spec Spec) ([]Photo, error) {
	spec.defaults()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("create %s: %w", dir, err)
	}
	rng := rand.New(rand.NewSource(spec.Seed))
	// Set sizes: random weights, at least one photo each, N in total.
	weights := make([]float64, spec.Sets)
	sum := 0.0
	for i := range weights {
		weights[i] = 0.4 + rng.Float64()*1.4
		sum += weights[i]
	}
	sizes := make([]int, spec.Sets)
	left := spec.N - spec.Sets
	for i := range sizes {
		sizes[i] = 1 + int(float64(spec.N-spec.Sets)*weights[i]/sum)
		left -= sizes[i] - 1
	}
	for i := 0; left > 0; i = (i + 1) % spec.Sets {
		sizes[i]++
		left--
	}
	type plan struct {
		set, orient int
		portrait    bool
		seed        int64
	}
	plans := make([]plan, 0, spec.N)
	for s, sz := range sizes {
		for range sz {
			p := plan{set: s, orient: 1, portrait: rng.Float64() < 0.25, seed: rng.Int63()}
			if rng.Float64() < 0.2 {
				p.orient = 6 + 2*rng.Intn(2) // 6 or 8
			}
			plans = append(plans, p)
		}
	}
	photos := make([]Photo, 0, len(plans))
	for i, p := range plans {
		w, h := spec.LongSide, spec.LongSide*2/3
		if p.portrait {
			w, h = h, w
		}
		photos = append(photos, Photo{Path: filepath.Join(dir, fmt.Sprintf("DSC%05d.JPG", 1000+i)), Set: p.set, Orient: p.orient, W: w, H: h})
	}
	err := par.ForEach(context.Background(), len(plans), par.CPUHalf(), func(_ context.Context, i int) error {
		p, ph := plans[i], photos[i]
		img := draw(ph.W, ph.H, p.set, spec.Sets, 1000+i, p.seed)
		if p.orient != 1 {
			img = rotateForStorage(img, p.orient)
		}
		raw, err := encode(img, p.orient)
		if err != nil {
			return err
		}
		return os.WriteFile(ph.Path, raw, 0o644)
	})
	if err != nil {
		return nil, err
	}
	return photos, nil
}

// draw paints the upright picture: the set's colour theme and the number.
func draw(w, h, set, sets, number int, seed int64) *image.RGBA {
	rng := rand.New(rand.NewSource(seed))
	hue := float64(set) / float64(sets)
	top := hsv(hue, 0.65, 0.85)
	bot := hsv(math.Mod(hue+0.08, 1), 0.8, 0.35)
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	shift := rng.Intn(21) - 10
	for y := range h {
		t := float64(y) / float64(max(1, h-1))
		c := mix(top, bot, t)
		for x := range w {
			o := img.PixOffset(x, y)
			img.Pix[o] = clamp8(int(c.R) + shift)
			img.Pix[o+1] = clamp8(int(c.G) + shift)
			img.Pix[o+2] = clamp8(int(c.B) + shift)
			img.Pix[o+3] = 255
		}
	}
	// A few shapes in the set's colour family, different per photo.
	for range 4 {
		rw, rh := w/8+rng.Intn(max(1, w/6)), h/8+rng.Intn(max(1, h/6))
		x0, y0 := rng.Intn(max(1, w-rw)), rng.Intn(max(1, h-rh))
		c := hsv(math.Mod(hue+0.04*rng.Float64(), 1), 0.4, 0.95)
		fill(img, x0, y0, rw, rh, c)
	}
	// The big number, white on a dark plate.
	digits := fmt.Sprint(number)
	dh := h / 2
	dw := dh * 5 / 10
	gap := dw / 4
	total := len(digits)*dw + (len(digits)-1)*gap
	if limit := w * 8 / 10; total > limit { // a portrait photo: shrink the number to fit its width
		dw = dw * limit / total
		dh = dw * 10 / 5
		gap = dw / 4
		total = len(digits)*dw + (len(digits)-1)*gap
	}
	x := (w - total) / 2
	y := (h - dh) / 2
	fill(img, x-gap, y-gap, total+2*gap, dh+2*gap, color.RGBA{R: 20, G: 20, B: 20, A: 255})
	for _, r := range digits {
		drawDigit(img, int(r-'0'), x, y, dw, dh)
		x += dw + gap
	}
	return img
}

// segs are the segments of a seven-segment digit: top, top-left, top-right,
// middle, bottom-left, bottom-right, bottom.
var segs = [10][7]bool{
	{true, true, true, false, true, true, true},
	{false, false, true, false, false, true, false},
	{true, false, true, true, true, false, true},
	{true, false, true, true, false, true, true},
	{false, true, true, true, false, true, false},
	{true, true, false, true, false, true, true},
	{true, true, false, true, true, true, true},
	{true, false, true, false, false, true, false},
	{true, true, true, true, true, true, true},
	{true, true, true, true, false, true, true},
}

func drawDigit(img *image.RGBA, d, x, y, w, h int) {
	t := max(2, w/5)
	white := color.RGBA{R: 255, G: 255, B: 255, A: 255}
	s := segs[d]
	if s[0] {
		fill(img, x, y, w, t, white)
	}
	if s[1] {
		fill(img, x, y, t, h/2, white)
	}
	if s[2] {
		fill(img, x+w-t, y, t, h/2, white)
	}
	if s[3] {
		fill(img, x, y+h/2-t/2, w, t, white)
	}
	if s[4] {
		fill(img, x, y+h/2, t, h-h/2, white)
	}
	if s[5] {
		fill(img, x+w-t, y+h/2, t, h-h/2, white)
	}
	if s[6] {
		fill(img, x, y+h-t, w, t, white)
	}
}

func fill(img *image.RGBA, x, y, w, h int, c color.RGBA) {
	b := img.Bounds()
	for yy := max(y, b.Min.Y); yy < min(y+h, b.Max.Y); yy++ {
		for xx := max(x, b.Min.X); xx < min(x+w, b.Max.X); xx++ {
			o := img.PixOffset(xx, yy)
			img.Pix[o], img.Pix[o+1], img.Pix[o+2], img.Pix[o+3] = c.R, c.G, c.B, 255
		}
	}
}

// rotateForStorage returns the pixels as stored in a file whose EXIF
// orientation is o (6 or 8), so that applying the tag gives img again.
func rotateForStorage(img *image.RGBA, o int) *image.RGBA {
	w, h := img.Bounds().Dx(), img.Bounds().Dy()
	out := image.NewRGBA(image.Rect(0, 0, h, w))
	for y := range w { // stored height = upright width
		for x := range h {
			var ux, uy int
			if o == 6 {
				ux, uy = w-1-y, x
			} else {
				ux, uy = y, h-1-x
			}
			po, pi := out.PixOffset(x, y), img.PixOffset(ux, uy)
			copy(out.Pix[po:po+4], img.Pix[pi:pi+4])
		}
	}
	return out
}

// encode writes a JPEG; orient > 1 adds a minimal EXIF APP1 segment.
func encode(img image.Image, orient int) ([]byte, error) {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 82}); err != nil {
		return nil, fmt.Errorf("encode jpeg: %w", err)
	}
	if orient <= 1 {
		return buf.Bytes(), nil
	}
	return WithOrientation(buf.Bytes(), orient), nil
}

// WithOrientation inserts an EXIF APP1 segment holding only the orientation
// tag right after the JPEG's SOI marker.
func WithOrientation(jpg []byte, orient int) []byte {
	var seg bytes.Buffer
	seg.WriteString("Exif\x00\x00")
	seg.WriteString("MM\x00\x2a")
	_ = binary.Write(&seg, binary.BigEndian, uint32(8)) // IFD0 offset
	_ = binary.Write(&seg, binary.BigEndian, uint16(1)) // one entry
	_ = binary.Write(&seg, binary.BigEndian, uint16(0x0112))
	_ = binary.Write(&seg, binary.BigEndian, uint16(3)) // SHORT
	_ = binary.Write(&seg, binary.BigEndian, uint32(1))
	_ = binary.Write(&seg, binary.BigEndian, uint16(orient))
	_ = binary.Write(&seg, binary.BigEndian, uint16(0))
	_ = binary.Write(&seg, binary.BigEndian, uint32(0)) // no next IFD
	out := make([]byte, 0, len(jpg)+seg.Len()+4)
	out = append(out, jpg[:2]...)
	out = append(out, 0xFF, 0xE1)
	out = binary.BigEndian.AppendUint16(out, uint16(seg.Len()+2))
	out = append(out, seg.Bytes()...)
	return append(out, jpg[2:]...)
}

func hsv(h, s, v float64) color.RGBA {
	i := int(h * 6)
	f := h*6 - float64(i)
	p, q, t := v*(1-s), v*(1-f*s), v*(1-(1-f)*s)
	var r, g, b float64
	switch i % 6 {
	case 0:
		r, g, b = v, t, p
	case 1:
		r, g, b = q, v, p
	case 2:
		r, g, b = p, v, t
	case 3:
		r, g, b = p, q, v
	case 4:
		r, g, b = t, p, v
	default:
		r, g, b = v, p, q
	}
	return color.RGBA{R: uint8(r * 255), G: uint8(g * 255), B: uint8(b * 255), A: 255}
}

func mix(a, b color.RGBA, t float64) color.RGBA {
	l := func(x, y uint8) uint8 { return uint8(float64(x) + (float64(y)-float64(x))*t) }
	return color.RGBA{R: l(a.R, b.R), G: l(a.G, b.G), B: l(a.B, b.B), A: 255}
}

func clamp8(v int) uint8 { return uint8(min(255, max(0, v))) }
