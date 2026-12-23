package paperwork

import (
	"bytes"
	"compress/zlib"
	"fmt"
	"image"
	"image/color"
	"math"
	"strings"
)

// A small vector PDF writer: pages measured in millimetres from the top left,
// the built-in PDF fonts, filled and stroked paths and RGB pictures. Enough for
// sheets that are printed, cut and folded, and sharp at any size.

const mm = 72 / 25.4

// Fonts.
const (
	sans = iota
	bold
	serif
	italic
	mono
)

var baseFonts = []string{"Helvetica", "Helvetica-Bold", "Times-Roman", "Times-Italic", "Courier"}

type rgb struct{ r, g, b float64 }

var (
	ink   = rgb{0.12, 0.10, 0.09}
	soft  = rgb{0.45, 0.40, 0.36}
	faint = rgb{0.72, 0.68, 0.62}
	seal  = rgb{0.70, 0.16, 0.12}
)

type page struct {
	w, h float64 // mm
	b    bytes.Buffer
}

type pdfDoc struct {
	pages  []*page
	images []image.Image
}

func (d *pdfDoc) add(w, h float64) *page {
	p := &page{w: w, h: h}
	d.pages = append(d.pages, p)
	return p
}

func (p *page) x(v float64) float64 { return v * mm }
func (p *page) y(v float64) float64 { return (p.h - v) * mm }

func (p *page) op(format string, a ...any) { fmt.Fprintf(&p.b, format+"\n", a...) }

func (p *page) fill(c rgb)           { p.op("%.3f %.3f %.3f rg", c.r, c.g, c.b) }
func (p *page) stroke(c rgb)         { p.op("%.3f %.3f %.3f RG", c.r, c.g, c.b) }
func (p *page) width(w float64)      { p.op("%.3f w", w*mm) }
func (p *page) dash(on, off float64) { p.op("[%.2f %.2f] 0 d", on*mm, off*mm) }
func (p *page) solid()               { p.op("[] 0 d") }

func (p *page) rect(x, y, w, h float64, paint string) {
	p.op("%.2f %.2f %.2f %.2f re %s", p.x(x), p.y(y+h), w*mm, h*mm, paint)
}

func (p *page) line(x0, y0, x1, y1 float64) {
	p.op("%.2f %.2f m %.2f %.2f l S", p.x(x0), p.y(y0), p.x(x1), p.y(y1))
}

// poly draws a path through points; paint is "S", "f" or "b".
func (p *page) poly(pts [][2]float64, paint string) {
	for i, q := range pts {
		c := "l"
		if i == 0 {
			c = "m"
		}
		p.op("%.2f %.2f %s", p.x(q[0]), p.y(q[1]), c)
	}
	if paint != "S" {
		p.op("h %s", paint)
		return
	}
	p.op("S")
}

func (p *page) circle(cx, cy, r float64, paint string) {
	const k = 0.5523
	x, y, R := p.x(cx), p.y(cy), r*mm
	p.op("%.2f %.2f m", x+R, y)
	p.op("%.2f %.2f %.2f %.2f %.2f %.2f c", x+R, y+k*R, x+k*R, y+R, x, y+R)
	p.op("%.2f %.2f %.2f %.2f %.2f %.2f c", x-k*R, y+R, x-R, y+k*R, x-R, y)
	p.op("%.2f %.2f %.2f %.2f %.2f %.2f c", x-R, y-k*R, x-k*R, y-R, x, y-R)
	p.op("%.2f %.2f %.2f %.2f %.2f %.2f c", x+k*R, y-R, x+R, y-k*R, x+R, y)
	p.op("h %s", paint)
}

var winAnsi = map[rune]byte{'€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '♯': '#', '♭': 'b'}

func encodeText(s string) string {
	var b strings.Builder
	for _, r := range s {
		c, ok := winAnsi[r]
		switch {
		case ok:
		case r >= 32 && r < 127, r >= 160 && r <= 255:
			c = byte(r)
		default:
			c = '?'
		}
		if c == '(' || c == ')' || c == '\\' {
			b.WriteByte('\\')
		}
		b.WriteByte(c)
	}
	return b.String()
}

// textWidth is near enough to centre and clip by (mm).
func textWidth(font int, size float64, s string) float64 {
	w := 0.0
	for _, r := range s {
		switch {
		case font == mono:
			w += 0.6
		case strings.ContainsRune("ijl|'.,:;!I ", r):
			w += 0.27
		case strings.ContainsRune("frt()-", r):
			w += 0.34
		case strings.ContainsRune("mwMW—…", r):
			w += 0.84
		case r >= 'A' && r <= 'Z':
			w += 0.67
		default:
			w += 0.52
		}
	}
	if font == serif || font == italic {
		w *= 0.9
	}
	if font == bold {
		w *= 1.05
	}
	return w * size / mm
}

func clipText(font int, size, maxW float64, s string) string {
	r := []rune(s)
	if textWidth(font, size, s) <= maxW {
		return s
	}
	for len(r) > 1 && textWidth(font, size, string(r)+"…") > maxW {
		r = r[:len(r)-1]
	}
	return string(r) + "…"
}

// wrap breaks words into lines no wider than maxW.
func wrap(font int, size, maxW float64, s string) []string {
	var out []string
	line := ""
	for _, w := range strings.Fields(s) {
		next := strings.TrimSpace(line + " " + w)
		if line != "" && textWidth(font, size, next) > maxW {
			out = append(out, line)
			next = w
		}
		line = next
	}
	if line != "" {
		out = append(out, line)
	}
	return out
}

// text writes s with its baseline at (x, y); size is in points.
func (p *page) text(x, y float64, font int, size float64, c rgb, s string) {
	p.fill(c)
	p.op("BT /F%d %.2f Tf %.2f %.2f Td (%s) Tj ET", font, size, p.x(x), p.y(y), encodeText(s))
}

func (p *page) centred(x, y float64, font int, size float64, c rgb, s string) {
	p.text(x-textWidth(font, size, s)/2, y, font, size, c, s)
}

// turned runs draw with the page rotated by deg around (cx, cy).
func (p *page) turned(cx, cy, deg float64, draw func()) {
	a := deg * math.Pi / 180
	x, y := p.x(cx), p.y(cy)
	cos, sin := math.Cos(a), math.Sin(a)
	p.op("q %.5f %.5f %.5f %.5f %.2f %.2f cm", cos, sin, -sin, cos, x-cos*x+sin*y, y-sin*x-cos*y)
	draw()
	p.op("Q")
}

// picture places an image in a box.
func (d *pdfDoc) picture(p *page, img image.Image, x, y, w, h float64) {
	d.images = append(d.images, img)
	p.op("q %.2f 0 0 %.2f %.2f %.2f cm /I%d Do Q", w*mm, h*mm, p.x(x), p.y(y+h), len(d.images)-1)
}

func deflate(b []byte) []byte {
	var out bytes.Buffer
	z := zlib.NewWriter(&out)
	_, _ = z.Write(b) // writing to memory
	_ = z.Close()
	return out.Bytes()
}

// bytes is the finished file.
func (d *pdfDoc) bytes() []byte {
	var out bytes.Buffer
	var offsets []int
	obj := func(body string, stream []byte) int {
		offsets = append(offsets, out.Len())
		n := len(offsets)
		fmt.Fprintf(&out, "%d 0 obj\n%s\n", n, body)
		if stream != nil {
			out.WriteString("stream\n")
			out.Write(stream)
			out.WriteString("\nendstream\n")
		}
		out.WriteString("endobj\n")
		return n
	}
	out.WriteString("%PDF-1.5\n%\xe2\xe3\xcf\xd3\n")
	// 1 catalog, 2 pages (written last, numbered first)
	offsets = append(offsets, 0, 0)
	var res strings.Builder
	res.WriteString("<< /Font <<")
	for i, f := range baseFonts {
		n := obj("<< /Type /Font /Subtype /Type1 /BaseFont /"+f+" /Encoding /WinAnsiEncoding >>", nil)
		fmt.Fprintf(&res, " /F%d %d 0 R", i, n)
	}
	res.WriteString(" >> /XObject <<")
	for i, img := range d.images {
		b := img.Bounds()
		raw := make([]byte, 0, b.Dx()*b.Dy()*3)
		for y := b.Min.Y; y < b.Max.Y; y++ {
			for x := b.Min.X; x < b.Max.X; x++ {
				c := color.NRGBAModel.Convert(img.At(x, y)).(color.NRGBA)
				raw = append(raw, c.R, c.G, c.B)
			}
		}
		data := deflate(raw)
		n := obj(fmt.Sprintf("<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length %d >>", b.Dx(), b.Dy(), len(data)), data)
		fmt.Fprintf(&res, " /I%d %d 0 R", i, n)
	}
	res.WriteString(" >> >>")
	var kids []string
	for _, p := range d.pages {
		data := deflate(p.b.Bytes())
		c := obj(fmt.Sprintf("<< /Filter /FlateDecode /Length %d >>", len(data)), data)
		n := obj(fmt.Sprintf("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2f %.2f] /Resources %s /Contents %d 0 R >>", p.w*mm, p.h*mm, res.String(), c), nil)
		kids = append(kids, fmt.Sprintf("%d 0 R", n))
	}
	for i, body := range []string{"<< /Type /Catalog /Pages 2 0 R >>", fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>", strings.Join(kids, " "), len(kids))} {
		offsets[i] = out.Len()
		fmt.Fprintf(&out, "%d 0 obj\n%s\nendobj\n", i+1, body)
	}
	xref := out.Len()
	fmt.Fprintf(&out, "xref\n0 %d\n0000000000 65535 f \n", len(offsets)+1)
	for _, o := range offsets {
		fmt.Fprintf(&out, "%010d 00000 n \n", o)
	}
	fmt.Fprintf(&out, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(offsets)+1, xref)
	return out.Bytes()
}
