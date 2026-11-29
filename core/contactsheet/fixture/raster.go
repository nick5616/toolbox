package fixture

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"math"

	cs "toolbox/core/contactsheet"
	"toolbox/core/pdfium"
)

// RenderPages renders every page of pdf at dpi (with the logo layer, as the
// page looks).
func RenderPages(ctx context.Context, r *pdfium.Renderer, pdf []byte, dpi int) ([]image.Image, error) {
	src := pdfium.BytesSource(pdf)
	n, err := r.PageCountFrom(ctx, src, "")
	if err != nil {
		return nil, err
	}
	out := make([]image.Image, 0, n)
	for p := 1; p <= n; p++ {
		img, err := r.RenderDPIFrom(ctx, src, "", p, dpi)
		if err != nil {
			return nil, fmt.Errorf("render page %d: %w", p, err)
		}
		out = append(out, img)
	}
	return out, nil
}

// FlatPDF makes a PDF whose pages are just the given page pictures (JPEG
// q 90, one image per page, no text): a "flattened" sheet.
func FlatPDF(pages []image.Image) []byte {
	w := newWriter()
	catalog := w.reserve()
	pagesObj := w.reserve()
	var kids []string
	for _, img := range pages {
		b := img.Bounds()
		obj := w.addStream(fmt.Sprintf("/Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", b.Dx(), b.Dy()), JPEG(img, 90))
		content := w.addStream("", []byte(fmt.Sprintf("q %.2f 0 0 %.2f 0 0 cm /P Do Q\n", PageW, PageH)))
		page := w.add(fmt.Sprintf("<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %.2f %.2f] /Contents %d 0 R /Resources << /XObject << /P %d 0 R >> >> >>",
			pagesObj, PageW, PageH, content, obj))
		kids = append(kids, fmt.Sprintf("%d 0 R", page))
	}
	w.set(pagesObj, fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>", joinRefs(kids), len(kids)))
	w.set(catalog, fmt.Sprintf("<< /Type /Catalog /Pages %d 0 R >>", pagesObj))
	return w.bytes(catalog)
}

func joinRefs(k []string) string {
	s := ""
	for i, x := range k {
		if i > 0 {
			s += " "
		}
		s += x
	}
	return s
}

// PixelBox converts a box in points to pixels at dpi.
func PixelBox(b cs.Rect, dpi int) cs.Rect {
	s := float64(dpi) / 72
	return cs.Rect{X: b.X * s, Y: b.Y * s, W: b.W * s, H: b.H * s}
}

// Scan makes a scanned-print look: rotated by degrees about the centre,
// tinted like paper, with sensor noise. Returns the picture and a function
// mapping an unrotated point to its place in the scan.
func Scan(src image.Image, degrees float64, seed int) (*image.RGBA, func(x, y float64) (float64, float64)) {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	out := image.NewRGBA(image.Rect(0, 0, w, h))
	th := degrees * math.Pi / 180
	cosT, sinT := math.Cos(th), math.Sin(th)
	cx, cy := float64(w)/2, float64(h)/2
	r := newRNG(seed)
	paper := [3]float64{246, 242, 232}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			// Inverse rotation: where in src does this pixel come from?
			dx, dy := float64(x)+0.5-cx, float64(y)+0.5-cy
			sx := cosT*dx + sinT*dy + cx - 0.5
			sy := -sinT*dx + cosT*dy + cy - 0.5
			var c [3]float64
			if sx < 0 || sy < 0 || sx > float64(w-1) || sy > float64(h-1) {
				c = paper
			} else {
				c = bilinear(src, b, sx, sy)
				// Paper tint: white goes cream, everything a touch warmer.
				for i := range c {
					c[i] = c[i] * paper[i] / 255
				}
			}
			n := (r.float() - 0.5) * 10
			out.SetRGBA(x, y, color.RGBA{clamp8(c[0] + n), clamp8(c[1] + n), clamp8(c[2] + n), 255})
		}
	}
	fwd := func(px, py float64) (float64, float64) {
		dx, dy := px-cx, py-cy
		return cosT*dx - sinT*dy + cx, sinT*dx + cosT*dy + cy
	}
	return out, fwd
}

func bilinear(img image.Image, b image.Rectangle, x, y float64) [3]float64 {
	x0, y0 := int(x), int(y)
	fx, fy := x-float64(x0), y-float64(y0)
	var c [3]float64
	for _, k := range [4][3]float64{{0, 0, (1 - fx) * (1 - fy)}, {1, 0, fx * (1 - fy)}, {0, 1, (1 - fx) * fy}, {1, 1, fx * fy}} {
		px := min(b.Min.X+x0+int(k[0]), b.Max.X-1)
		py := min(b.Min.Y+y0+int(k[1]), b.Max.Y-1)
		r, g, bl, _ := img.At(px, py).RGBA()
		c[0] += float64(r>>8) * k[2]
		c[1] += float64(g>>8) * k[2]
		c[2] += float64(bl>>8) * k[2]
	}
	return c
}

// Irregular makes a 1600×2000 white sheet with a 3-column × 5-row layout,
// uneven gaps and two empty slots (row 2 col 3, row 5 col 1): 13 pictures,
// no captions. Returns the picture and the 13 boxes in reading order.
func Irregular() (*image.RGBA, []cs.Rect) {
	img := image.NewRGBA(image.Rect(0, 0, 1600, 2000))
	draw.Draw(img, img.Bounds(), &image.Uniform{color.RGBA{255, 255, 255, 255}}, image.Point{}, draw.Src)
	xs := []int{90, 610, 1110}            // uneven column starts
	ys := []int{80, 460, 830, 1220, 1590} // uneven row starts
	widths := []int{420, 400, 410}
	heights := []int{300, 300, 320, 290, 310}
	boxes := []cs.Rect{}
	seed := 500
	for r := 0; r < 5; r++ {
		for c := 0; c < 3; c++ {
			if (r == 1 && c == 2) || (r == 4 && c == 0) {
				continue
			}
			seed++
			w, h := widths[c], heights[r]
			pic := Photo(seed, w, h)
			at := image.Rect(xs[c], ys[r], xs[c]+w, ys[r]+h)
			draw.Draw(img, at, pic, image.Point{}, draw.Src)
			boxes = append(boxes, cs.Rect{X: float64(at.Min.X), Y: float64(at.Min.Y), W: float64(w), H: float64(h)})
		}
	}
	return img, boxes
}

// PhotoSet makes n pictures in bursts: every 5 consecutive seeds share a
// setup's colours and differ slightly (for Picks' grouping tests). Setup
// k covers seeds 8k..8k+7 (Photo groups seed/8).
func PhotoSet(n, w, h int) []*image.RGBA {
	out := make([]*image.RGBA, n)
	for i := range out {
		out[i] = Photo(i, w, h)
	}
	return out
}
