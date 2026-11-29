package sheetsplit

import (
	"context"
	"image"

	cs "toolbox/core/contactsheet"
)

// gridBoxes computes the user's grid on a page of pw × ph units: the picture
// box of every cell and its caption band (SPEC §4.2 Grid). Margins and gaps
// are percentages of the page. The result is in reading order (row by row).
func gridBoxes(g Grid, pw, ph float64) []foundBox {
	left, right := g.Left/100*pw, g.Right/100*pw
	top, bottom := g.Top/100*ph, g.Bottom/100*ph
	gapX, gapY := g.GapX/100*pw, g.GapY/100*ph
	cw := (pw - left - right - gapX*float64(g.Cols-1)) / float64(g.Cols)
	chh := (ph - top - bottom - gapY*float64(g.Rows-1)) / float64(g.Rows)
	if cw <= 0 || chh <= 0 {
		return nil
	}
	band := 0.0
	if g.Caption != CaptionNone {
		band = chh * g.CaptionSize / 100
	}
	out := make([]foundBox, 0, g.Rows*g.Cols)
	for r := 0; r < g.Rows; r++ {
		for c := 0; c < g.Cols; c++ {
			x, y := left+float64(c)*(cw+gapX), top+float64(r)*(chh+gapY)
			fb := foundBox{}
			switch g.Caption {
			case CaptionBelow:
				fb.box = cs.Rect{X: x, Y: y, W: cw, H: chh - band}
				fb.capBox = cs.Rect{X: x, Y: y + chh - band, W: cw, H: band}
			case CaptionAbove:
				fb.box = cs.Rect{X: x, Y: y + band, W: cw, H: chh - band}
				fb.capBox = cs.Rect{X: x, Y: y, W: cw, H: band}
			default:
				fb.box = cs.Rect{X: x, Y: y, W: cw, H: chh}
			}
			out = append(out, fb)
		}
	}
	return out
}

// gridPage lays the user's grid over a page picture: boxes from the grid,
// cells with (almost) no content dropped, then each picture's edges refined
// (step 7) unless the grid is Exact.
func gridPage(ctx context.Context, img image.Image, g Grid, p findParams) ([]foundBox, *image.RGBA, error) {
	full := toRGBA(img)
	w, h := full.Rect.Dx(), full.Rect.Dy()
	wk, scale := downscale(full, workLong)
	bg := ringMedian(wk)
	thr := fgThreshold(p.Sensitivity)
	var out []foundBox
	for _, fb := range gridBoxes(g, float64(w), float64(h)) {
		if err := ctx.Err(); err != nil {
			return nil, full, err
		}
		// Empty cell: nothing but background inside it.
		ir := irect{int(fb.box.X / scale), int(fb.box.Y / scale), int((fb.box.X + fb.box.W) / scale), int((fb.box.Y + fb.box.H) / scale)}
		ir = irect{clampInt(ir.x0, 0, wk.Rect.Dx()), clampInt(ir.y0, 0, wk.Rect.Dy()), clampInt(ir.x1, 0, wk.Rect.Dx()), clampInt(ir.y1, 0, wk.Rect.Dy())}
		if ir.w() < 1 || ir.h() < 1 {
			continue
		}
		n := 0
		for y := ir.y0; y < ir.y1; y++ {
			for x := ir.x0; x < ir.x1; x++ {
				if chanDist(wk.Pix, y*wk.Stride+x*4, bg) > thr {
					n++
				}
			}
		}
		if float64(n) < 0.02*float64(ir.w()*ir.h()) {
			continue
		}
		if !g.Exact {
			fb.box = refineBox(full, bg, thr, fb.box)
		}
		fb.box = trimRect(fb.box, float64(p.Trim), w, h)
		if fb.capBox.W > 0 {
			fb.capBox = clipRect(fb.capBox, w, h)
		}
		out = append(out, fb)
	}
	return out, full, nil
}
