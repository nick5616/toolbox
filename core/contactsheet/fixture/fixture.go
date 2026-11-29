// Package fixture makes synthetic contact sheets for Phase 23's tests (SPEC
// §7.1): photo-like pictures, a see-through logo, PDFs shaped like a real
// proof sheet (embedded JPEG per cell, captions as text, drawn column by
// column, the logo as a separate layer over every cell) and the truth to
// check against. Everything is deterministic and generated at test time; no
// third-party or personal pictures are ever used.
package fixture

import (
	"bytes"
	"compress/zlib"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"math"
	"strings"

	cs "toolbox/core/contactsheet"
)

// rng is a small deterministic generator (xorshift64*).
type rng struct{ s uint64 }

func newRNG(seed int) *rng { return &rng{s: uint64(seed)*0x9E3779B97F4A7C15 + 1} }

func (r *rng) next() uint64 {
	r.s ^= r.s >> 12
	r.s ^= r.s << 25
	r.s ^= r.s >> 27
	return r.s * 2685821657736338717
}

func (r *rng) float() float64 { return float64(r.next()>>11) / float64(1<<53) }

func clamp8(v float64) uint8 {
	if v < 0 {
		return 0
	}
	if v > 255 {
		return 255
	}
	return uint8(v + 0.5)
}

// Photo makes a w×h photo-like picture from seed: a two-colour gradient, a
// figure (ellipses), a few shapes, texture and noise. Neighbouring seeds in
// the same "setup" (seed/8) share colours, like a burst.
func Photo(seed, w, h int) *image.RGBA {
	setup := newRNG(seed/8 + 1000)
	r := newRNG(seed)
	c1 := [3]float64{40 + 150*setup.float(), 40 + 150*setup.float(), 40 + 150*setup.float()}
	c2 := [3]float64{40 + 150*setup.float(), 40 + 150*setup.float(), 40 + 150*setup.float()}
	fig := [3]float64{80 + 120*setup.float(), 60 + 100*setup.float(), 50 + 100*setup.float()}
	fx, fy := 0.35+0.3*r.float(), 0.35+0.25*r.float()
	type shape struct {
		x, y, rx, ry float64
		c            [3]float64
		rect         bool
	}
	shapes := []shape{}
	for i := 0; i < 5; i++ {
		shapes = append(shapes, shape{r.float(), r.float(), 0.05 + 0.12*r.float(), 0.05 + 0.12*r.float(),
			[3]float64{255 * r.float(), 255 * r.float(), 255 * r.float()}, i%2 == 0})
	}
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		v := float64(y) / float64(h)
		for x := 0; x < w; x++ {
			u := float64(x) / float64(w)
			t := 0.5*v + 0.3*u + 0.08*math.Sin(u*17+v*9+float64(seed))
			c := [3]float64{c1[0]*(1-t) + c2[0]*t, c1[1]*(1-t) + c2[1]*t, c1[2]*(1-t) + c2[2]*t}
			for _, s := range shapes {
				dx, dy := (u-s.x)/s.rx, (v-s.y)/s.ry
				if (s.rect && math.Abs(dx) < 1 && math.Abs(dy) < 1) || (!s.rect && dx*dx+dy*dy < 1) {
					c = [3]float64{0.4*c[0] + 0.6*s.c[0], 0.4*c[1] + 0.6*s.c[1], 0.4*c[2] + 0.6*s.c[2]}
				}
			}
			// A figure: head and body.
			hx, hy := (u-fx)/0.11, (v-(fy-0.18))/0.08
			bx, by := (u-fx)/0.2, (v-(fy+0.15))/0.25
			if hx*hx+hy*hy < 1 || bx*bx+by*by < 1 {
				shade := 0.75 + 0.25*math.Cos(hx+by)
				c = [3]float64{fig[0] * shade, fig[1] * shade, fig[2] * shade}
			}
			tex := 6 * math.Sin(float64(x)*0.9+float64(y)*0.35)
			n := (r.float() - 0.5) * 14
			img.SetRGBA(x, y, color.RGBA{clamp8(c[0] + tex + n), clamp8(c[1] + tex + n), clamp8(c[2] + tex + n), 255})
		}
	}
	return img
}

// Logo makes a w×h logo: a ring with a bar through it and a small square,
// in near-white, with antialiased straight alpha (0 outside the shape).
// Our own shape; nothing like any real brand.
func Logo(w, h int) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	cx, cy := float64(w)*0.38, float64(h)*0.5
	R := float64(h) * 0.42
	ring := R * 0.16
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			fx, fy := float64(x)+0.5, float64(y)+0.5
			d := math.Hypot(fx-cx, fy-cy)
			a := 1 - smooth(math.Abs(d-R)-ring)
			// Bar across the ring to the right.
			if fx > cx-R && fx < float64(w)*0.95 {
				a = math.Max(a, 1-smooth(math.Abs(fy-cy)-float64(h)*0.07))
			}
			// A square at the right end.
			if math.Abs(fx-float64(w)*0.85) < float64(h)*0.13 && math.Abs(fy-cy-float64(h)*0.22) < float64(h)*0.13 {
				a = math.Max(a, 1)
			}
			if a > 0 {
				img.SetNRGBA(x, y, color.NRGBA{238, 238, 236, clamp8(255 * a)})
			}
		}
	}
	return img
}

// smooth is a 1-px antialiasing ramp: 0 inside (d ≤ -0.5), 1 outside.
func smooth(d float64) float64 {
	if d <= -0.5 {
		return 0
	}
	if d >= 0.5 {
		return 1
	}
	return d + 0.5
}

// Composite draws logo (straight alpha) scaled into box on dst, with the
// whole logo's opacity multiplied by opacity: J = α·W + (1−α)·I per channel.
// It returns the effective alpha map (box-sized, 0..1) used, so tests can
// compare an estimate to the truth.
func Composite(dst *image.RGBA, logo *image.NRGBA, box image.Rectangle, opacity float64) [][]float64 {
	lb := logo.Bounds()
	alpha := make([][]float64, box.Dy())
	for y := 0; y < box.Dy(); y++ {
		alpha[y] = make([]float64, box.Dx())
		for x := 0; x < box.Dx(); x++ {
			// Bilinear sample of the logo at the box position.
			sx := (float64(x)+0.5)*float64(lb.Dx())/float64(box.Dx()) - 0.5
			sy := (float64(y)+0.5)*float64(lb.Dy())/float64(box.Dy()) - 0.5
			c, a := sampleNRGBA(logo, sx, sy)
			a *= opacity
			alpha[y][x] = a
			px, py := box.Min.X+x, box.Min.Y+y
			if !(image.Point{px, py}.In(dst.Bounds())) || a == 0 {
				continue
			}
			o := dst.RGBAAt(px, py)
			dst.SetRGBA(px, py, color.RGBA{
				clamp8(a*c[0] + (1-a)*float64(o.R)),
				clamp8(a*c[1] + (1-a)*float64(o.G)),
				clamp8(a*c[2] + (1-a)*float64(o.B)), 255})
		}
	}
	return alpha
}

func sampleNRGBA(img *image.NRGBA, x, y float64) ([3]float64, float64) {
	b := img.Bounds()
	x0, y0 := int(math.Floor(x)), int(math.Floor(y))
	fx, fy := x-float64(x0), y-float64(y0)
	var col [3]float64
	var alpha float64
	for _, k := range [4][3]float64{{0, 0, (1 - fx) * (1 - fy)}, {1, 0, fx * (1 - fy)}, {0, 1, (1 - fx) * fy}, {1, 1, fx * fy}} {
		px := min(max(x0+int(k[0]), b.Min.X), b.Max.X-1)
		py := min(max(y0+int(k[1]), b.Min.Y), b.Max.Y-1)
		c := img.NRGBAAt(px, py)
		a := float64(c.A) / 255 * k[2]
		alpha += a
		col[0] += float64(c.R) * a
		col[1] += float64(c.G) * a
		col[2] += float64(c.B) * a
	}
	if alpha > 0 {
		col[0], col[1], col[2] = col[0]/alpha, col[1]/alpha, col[2]/alpha
	}
	return col, alpha
}

// JPEG encodes img at quality q.
func JPEG(img image.Image, q int) []byte {
	var b bytes.Buffer
	if err := jpeg.Encode(&b, img, &jpeg.Options{Quality: q}); err != nil {
		panic(err) // encoding to memory can't fail for an RGBA
	}
	return b.Bytes()
}

// SheetOptions shape a synthetic sheet PDF.
type SheetOptions struct {
	Cells       int     // pictures (default 20)
	Rows, Cols  int     // per page (default 4 × 4)
	PicW, PicH  int     // embedded pixel size (default 283 × 425)
	Prefix      string  // caption prefix (default "TST")
	Ext         string  // caption extension (default ".ARW")
	LogoOpacity float64 // 0 = no logo layer (default 0.35)
	NoText      bool    // leave captions out
	JPEGQuality int     // default 85
}

func (o *SheetOptions) defaults() {
	if o.Cells == 0 {
		o.Cells = 20
	}
	if o.Rows == 0 {
		o.Rows = 4
	}
	if o.Cols == 0 {
		o.Cols = 4
	}
	if o.PicW == 0 {
		o.PicW, o.PicH = 283, 425
	}
	if o.Prefix == "" {
		o.Prefix = "TST"
	}
	if o.Ext == "" {
		o.Ext = ".ARW"
	}
	if o.JPEGQuality == 0 {
		o.JPEGQuality = 85
	}
}

// Page geometry (A4, points), matching the measured real sheet.
const (
	PageW = 595.28
	PageH = 841.89
)

// TruthCell is what a splitter must find for one picture.
type TruthCell struct {
	N       int     `json:"n"`
	Page    int     `json:"page"`
	Row     int     `json:"row"`
	Col     int     `json:"col"`
	Box     cs.Rect `json:"box"` // points, top-left origin
	Caption string  `json:"caption"`
	Seed    int     `json:"seed"` // Photo(Seed, PicW, PicH) is the picture
	JPEG    []byte  `json:"-"`    // the embedded stream, byte for byte
}

// TruthLayer is a logo layer drawn over a cell.
type TruthLayer struct {
	Page int     `json:"page"`
	Box  cs.Rect `json:"box"`
	Over int     `json:"over"` // cell N
}

// Truth is everything a test checks a split against.
type Truth struct {
	Pages  int          `json:"pages"`
	Cells  []TruthCell  `json:"cells"` // reading order
	Layers []TruthLayer `json:"layers"`
	Logo   *image.NRGBA `json:"-"` // the logo layer's pixels (alpha = shape; the PDF applies LogoOpacity)
}

// Caption returns the caption of picture n (1-based).
func Caption(prefix, ext string, n int) string { return fmt.Sprintf("%s%05d%s", prefix, n, ext) }

// Cell geometry in points for (row, col), 0-based, on a page.
func cellBox(o SheetOptions, row, col int) cs.Rect {
	marginX, marginTop := 23.31, 12.0
	pitchX := (PageW - 2*marginX + 22.6) / float64(o.Cols)
	pitchY := (PageH - 2*marginTop) / float64(o.Rows)
	w := pitchX - 22.6
	h := w * float64(o.PicH) / float64(o.PicW)
	if h > pitchY-24 {
		h = pitchY - 24
		w = h * float64(o.PicW) / float64(o.PicH)
	}
	return cs.Rect{X: marginX + float64(col)*pitchX, Y: marginTop + float64(row)*pitchY, W: w, H: h}
}

// SheetPDF builds a synthetic proof sheet and its truth. Pictures are drawn
// column by column (like the real sheet), each caption is Helvetica text
// centred under its picture, and the logo is one image (with a soft mask)
// drawn over the centre of every picture through an ExtGState with
// LogoOpacity.
func SheetPDF(o SheetOptions) ([]byte, Truth) {
	o.defaults()
	per := o.Rows * o.Cols
	pages := (o.Cells + per - 1) / per
	tr := Truth{Pages: pages, Cells: []TruthCell{}, Layers: []TruthLayer{}}
	w := newWriter()
	catalog := w.reserve()
	pagesObj := w.reserve()
	font := w.add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
	gs := w.add(fmt.Sprintf("<< /Type /ExtGState /ca %.3f /CA %.3f >>", o.LogoOpacity, o.LogoOpacity))
	var logoObj int
	if o.LogoOpacity > 0 {
		logo := Logo(720, 480)
		tr.Logo = logo
		rgb := make([]byte, 0, 720*480*3)
		alpha := make([]byte, 0, 720*480)
		for i := 0; i < len(logo.Pix); i += 4 {
			rgb = append(rgb, logo.Pix[i], logo.Pix[i+1], logo.Pix[i+2])
			alpha = append(alpha, logo.Pix[i+3])
		}
		smask := w.addStream("/Type /XObject /Subtype /Image /Width 720 /Height 480 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode", deflate(alpha))
		logoObj = w.addStream(fmt.Sprintf("/Type /XObject /Subtype /Image /Width 720 /Height 480 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask %d 0 R", smask), deflate(rgb))
	}
	var kids []string
	n := 0
	for p := 1; p <= pages; p++ {
		count := min(per, o.Cells-(p-1)*per)
		var content strings.Builder
		xobjs := []string{}
		type placed struct {
			row, col, n int
			box         cs.Rect
		}
		var cells []placed
		for i := 0; i < count; i++ {
			row, col := i/o.Cols, i%o.Cols
			cells = append(cells, placed{row, col, (p-1)*per + i + 1, cellBox(o, row, col)})
		}
		// Draw column by column.
		for col := 0; col < o.Cols; col++ {
			for _, c := range cells {
				if c.col != col {
					continue
				}
				seed := c.n
				pic := JPEG(Photo(seed, o.PicW, o.PicH), o.JPEGQuality)
				obj := w.addStream(fmt.Sprintf("/Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", o.PicW, o.PicH), pic)
				name := fmt.Sprintf("Im%d", c.n)
				xobjs = append(xobjs, fmt.Sprintf("/%s %d 0 R", name, obj))
				b := c.box
				fmt.Fprintf(&content, "q %.4f 0 0 %.4f %.4f %.4f cm /%s Do Q\n", b.W, b.H, b.X, PageH-b.Y-b.H, name)
				cap := Caption(o.Prefix, o.Ext, c.n)
				if !o.NoText {
					tw := helveticaWidth(cap) * 12 / 1000
					fmt.Fprintf(&content, "BT /F1 12 Tf 0 0 0 rg 1 0 0 1 %.4f %.4f Tm (%s) Tj ET\n", b.X+(b.W-tw)/2, PageH-b.Y-b.H-15.1, cap)
				}
				tr.Cells = append(tr.Cells, TruthCell{N: c.n, Page: p, Row: c.row + 1, Col: c.col + 1, Box: b, Caption: cap, Seed: seed, JPEG: pic})
			}
		}
		if logoObj != 0 {
			xobjs = append(xobjs, fmt.Sprintf("/Logo %d 0 R", logoObj))
			for _, c := range cells {
				lw, lh := c.box.W*0.6, c.box.W*0.4
				lx, ly := c.box.X+(c.box.W-lw)/2, c.box.Y+(c.box.H-lh)/2
				fmt.Fprintf(&content, "q /GS0 gs %.4f 0 0 %.4f %.4f %.4f cm /Logo Do Q\n", lw, lh, lx, PageH-ly-lh)
				tr.Layers = append(tr.Layers, TruthLayer{Page: p, Box: cs.Rect{X: lx, Y: ly, W: lw, H: lh}, Over: c.n})
			}
		}
		n += count
		cont := w.addStream("", []byte(content.String()))
		page := w.add(fmt.Sprintf("<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %.2f %.2f] /Contents %d 0 R /Resources << /Font << /F1 %d 0 R >> /ExtGState << /GS0 %d 0 R >> /XObject << %s >> >> >>",
			pagesObj, PageW, PageH, cont, font, gs, strings.Join(xobjs, " ")))
		kids = append(kids, fmt.Sprintf("%d 0 R", page))
	}
	// Truth in reading order (page, row, col).
	sortCells(tr.Cells)
	w.set(pagesObj, fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>", strings.Join(kids, " "), len(kids)))
	w.set(catalog, fmt.Sprintf("<< /Type /Catalog /Pages %d 0 R >>", pagesObj))
	return w.bytes(catalog), tr
}

func sortCells(c []TruthCell) {
	for i := 1; i < len(c); i++ {
		for j := i; j > 0 && less(c[j], c[j-1]); j-- {
			c[j], c[j-1] = c[j-1], c[j]
		}
	}
}

func less(a, b TruthCell) bool {
	if a.Page != b.Page {
		return a.Page < b.Page
	}
	if a.Row != b.Row {
		return a.Row < b.Row
	}
	return a.Col < b.Col
}

// helveticaWidth is the Helvetica advance of s in 1/1000 em (digits,
// capitals and the dot are enough for captions).
func helveticaWidth(s string) float64 {
	w := 0.0
	for _, r := range s {
		switch {
		case r >= '0' && r <= '9':
			w += 556
		case r == '.':
			w += 278
		case r == '_' || r == '-':
			w += 556
		case strings.ContainsRune("ACDGHNOQRUVW", r):
			w += 722
		case strings.ContainsRune("BEKPSXY", r):
			w += 667
		case strings.ContainsRune("FTZ", r):
			w += 611
		case r == 'I':
			w += 278
		case r == 'J':
			w += 500
		case r == 'L':
			w += 556
		case r == 'M':
			w += 833
		default:
			w += 556
		}
	}
	return w
}

func deflate(b []byte) []byte {
	var buf bytes.Buffer
	zw := zlib.NewWriter(&buf)
	_, _ = zw.Write(b)
	_ = zw.Close()
	return buf.Bytes()
}

// writer is a minimal PDF 1.4 writer.
type writer struct {
	objs [][]byte
}

func newWriter() *writer { return &writer{} }

func (w *writer) reserve() int { w.objs = append(w.objs, nil); return len(w.objs) }

func (w *writer) set(id int, dict string) { w.objs[id-1] = []byte(dict) }

func (w *writer) add(dict string) int {
	w.objs = append(w.objs, []byte(dict))
	return len(w.objs)
}

func (w *writer) addStream(dict string, data []byte) int {
	var b bytes.Buffer
	fmt.Fprintf(&b, "<< %s /Length %d >>\nstream\n", dict, len(data))
	b.Write(data)
	b.WriteString("\nendstream")
	w.objs = append(w.objs, b.Bytes())
	return len(w.objs)
}

func (w *writer) bytes(root int) []byte {
	var b bytes.Buffer
	b.WriteString("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
	offs := make([]int, len(w.objs))
	for i, o := range w.objs {
		offs[i] = b.Len()
		fmt.Fprintf(&b, "%d 0 obj\n", i+1)
		b.Write(o)
		b.WriteString("\nendobj\n")
	}
	xref := b.Len()
	fmt.Fprintf(&b, "xref\n0 %d\n0000000000 65535 f \n", len(w.objs)+1)
	for _, off := range offs {
		fmt.Fprintf(&b, "%010d 00000 n \n", off)
	}
	fmt.Fprintf(&b, "trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(w.objs)+1, root, xref)
	return b.Bytes()
}
