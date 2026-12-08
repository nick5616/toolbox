package glam

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"strings"

	xdraw "golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/basicfont"
	"golang.org/x/image/math/fixed"
)

// Pure-Go compositing for the look grid, before / after and the photo strip.
// Text uses the built-in 7x13 bitmap font scaled up (ASCII only: anything
// else prints as "?"), so it needs no font files and no host round trip.

var (
	paperColor = color.NRGBA{255, 247, 251, 255}
	inkColor   = color.NRGBA{90, 58, 74, 255}
	lineColor  = color.NRGBA{255, 255, 255, 255}
)

// Strip geometry: 2 × 6 in at 600 dpi.
const (
	StripW       = 1200
	StripH       = 3600
	stripMargin  = 60
	stripGap     = 30
	stripTextH   = 360
	gridPad      = 24
	gridGap      = 16
	gridLabelH   = 44
	compareGap   = 6
	compareLong  = 4096
	gridTileLong = 1024
)

func asciiOnly(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= 32 && r < 127:
			b.WriteRune(r)
		case r == '—' || r == '–':
			b.WriteByte('-')
		default:
			b.WriteByte('?')
		}
	}
	return b.String()
}

// drawText draws s into dst inside area, scaled by an integer factor (largest
// up to maxScale that fits), centred.
func drawText(dst *image.NRGBA, area image.Rectangle, s string, col color.NRGBA, maxScale int) {
	s = strings.TrimSpace(asciiOnly(s))
	if s == "" {
		return
	}
	const gw, gh = 7, 13
	scale := maxScale
	for scale > 1 && (len(s)*gw*scale > area.Dx() || gh*scale > area.Dy()) {
		scale--
	}
	// Truncate when even 1x doesn't fit.
	if maxChars := area.Dx() / (gw * scale); len(s) > maxChars {
		if maxChars < 4 {
			return
		}
		s = strings.TrimSpace(s[:maxChars-3]) + "..."
	}
	tmp := image.NewNRGBA(image.Rect(0, 0, len(s)*gw, gh))
	d := font.Drawer{Dst: tmp, Src: image.NewUniform(col), Face: basicfont.Face7x13, Dot: fixed.P(0, 11)}
	d.DrawString(s)
	w, h := tmp.Bounds().Dx()*scale, gh*scale
	x := area.Min.X + (area.Dx()-w)/2
	y := area.Min.Y + (area.Dy()-h)/2
	xdraw.NearestNeighbor.Scale(dst, image.Rect(x, y, x+w, y+h), tmp, tmp.Bounds(), xdraw.Over, nil)
}

func fill(dst *image.NRGBA, r image.Rectangle, c color.NRGBA) {
	xdraw.Draw(dst, r, image.NewUniform(c), image.Point{}, xdraw.Src)
}

// composeGrid lays tiles (all tw × th) out in cols columns, with the names
// under them when labels is non-nil.
func composeGrid(tiles []image.Image, labels []string, cols, tw, th int) *image.NRGBA {
	rows := (len(tiles) + cols - 1) / cols
	lh := 0
	if labels != nil {
		lh = gridLabelH
	}
	w := gridPad*2 + cols*tw + (cols-1)*gridGap
	h := gridPad*2 + rows*(th+lh) + (rows-1)*gridGap
	dst := image.NewNRGBA(image.Rect(0, 0, w, h))
	fill(dst, dst.Bounds(), paperColor)
	for i, t := range tiles {
		c, r := i%cols, i/cols
		x := gridPad + c*(tw+gridGap)
		y := gridPad + r*(th+lh+gridGap)
		xdraw.CatmullRom.Scale(dst, image.Rect(x, y, x+tw, y+th), t, t.Bounds(), xdraw.Src, nil)
		if labels != nil && i < len(labels) {
			drawText(dst, image.Rect(x, y+th, x+tw, y+th+lh), labels[i], inkColor, 2)
		}
	}
	return dst
}

// composeCompare puts before and after together ("side" or "split"). Both
// images have the same size.
func composeCompare(before, after image.Image, layout string) *image.NRGBA {
	b := after.Bounds()
	w, h := b.Dx(), b.Dy()
	if layout != "split" {
		dst := image.NewNRGBA(image.Rect(0, 0, w*2+compareGap, h))
		fill(dst, dst.Bounds(), lineColor)
		xdraw.Draw(dst, image.Rect(0, 0, w, h), before, before.Bounds().Min, xdraw.Src)
		xdraw.Draw(dst, image.Rect(w+compareGap, 0, w*2+compareGap, h), after, b.Min, xdraw.Src)
		return dst
	}
	dst := image.NewNRGBA(image.Rect(0, 0, w, h))
	xdraw.Draw(dst, dst.Bounds(), after, b.Min, xdraw.Src)
	// The original shows above the diagonal from the top right to the bottom left.
	line := max(2, w/400)
	for y := 0; y < h; y++ {
		// x/w + y/h < 1  <=>  x < w*(1 - y/h)
		edge := w * (h - y) / h
		for x := 0; x < min(edge, w); x++ {
			dst.Set(x, y, before.At(before.Bounds().Min.X+x, before.Bounds().Min.Y+y))
		}
		for x := max(edge-line/2, 0); x < min(edge+(line+1)/2, w); x++ {
			dst.SetNRGBA(x, y, lineColor)
		}
	}
	return dst
}

// coverCrop is the part of src that fills a w×h slot (anchored at anchorY of
// the spare height, 0 = top, 1 = bottom).
func coverCrop(src image.Rectangle, w, h int, anchorY float64) image.Rectangle {
	sw, sh := src.Dx(), src.Dy()
	if int64(sw)*int64(h) > int64(sh)*int64(w) { // source is wider: crop the sides
		cw := sh * w / h
		x := src.Min.X + (sw-cw)/2
		return image.Rect(x, src.Min.Y, x+cw, src.Max.Y)
	}
	ch := sw * h / w
	y := src.Min.Y + int(float64(sh-ch)*anchorY)
	return image.Rect(src.Min.X, y, src.Max.X, y+ch)
}

// composeStrip stacks 2–4 photos into the 1200 × 3600 strip with text at the bottom.
func composeStrip(photos []image.Image, text string) *image.NRGBA {
	dst := image.NewNRGBA(image.Rect(0, 0, StripW, StripH))
	fill(dst, dst.Bounds(), paperColor)
	n := len(photos)
	if n == 0 {
		return dst
	}
	slotW := StripW - 2*stripMargin
	slotH := (StripH - stripMargin - stripTextH - stripGap*(n-1)) / n
	for i, p := range photos {
		y := stripMargin + i*(slotH+stripGap)
		r := image.Rect(stripMargin, y, stripMargin+slotW, y+slotH)
		xdraw.CatmullRom.Scale(dst, r, p, coverCrop(p.Bounds(), slotW, slotH, 0.3), xdraw.Src, nil)
	}
	drawText(dst, image.Rect(stripMargin, StripH-stripTextH, StripW-stripMargin, StripH-stripMargin), text, inkColor, 6)
	return dst
}

// encodeImage encodes img as ".png" or ".jpg".
func encodeImage(img image.Image, ext string) ([]byte, error) {
	var buf bytes.Buffer
	var err error
	switch ext {
	case ".png":
		err = (&png.Encoder{CompressionLevel: png.DefaultCompression}).Encode(&buf, img)
	case ".jpg":
		err = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 92})
	default:
		err = fmt.Errorf("unsupported extension %q", ext)
	}
	return buf.Bytes(), err
}

func xdrawScale(dst *image.NRGBA, src image.Image) {
	xdraw.CatmullRom.Scale(dst, dst.Bounds(), src, src.Bounds(), xdraw.Src, nil)
}
