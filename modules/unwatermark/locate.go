package unwatermark

import (
	"image"
	"math"
)

// Locating a template on a picture (SPEC §4.3 "Remove" step 1): place it by
// its anchor and scale rule, then refine by normalised cross-correlation of
// edge maps within ±3 % of the picture's size.

const (
	// locateMinPeak is the lowest NCC peak that counts as "logo found".
	locateMinPeak = 0.25
	// alignMinPeak is the lowest peak for a picture to join an estimate.
	alignMinPeak = 0.35
	// searchFrac is the alignment search range, as a fraction of the size.
	searchFrac = 0.03
	freeFrac   = 0.15
)

// alphaPlane returns the template's opacity as a plane at the logo's own
// size (the reference size).
func (t Template) alphaPlane() *plane {
	b := t.Logo.Bounds()
	p := newPlane(b.Dx(), b.Dy())
	for y := 0; y < b.Dy(); y++ {
		for x := 0; x < b.Dx(); x++ {
			p.v[y*p.w+x] = float32(t.Logo.NRGBAAt(b.Min.X+x, b.Min.Y+y).A) / 255
		}
	}
	return p
}

func (t Template) scaleFor(w, h int, rule ScaleRule) float64 {
	switch rule {
	case ScaleFixed:
		return 1
	case ScaleWithShortSide:
		return float64(min(w, h)) / float64(max(1, min(t.RefW, t.RefH)))
	}
	return float64(w) / float64(max(1, t.RefW))
}

// nominalBox is where the template's box sits on a w×h picture by its rule
// and anchor (may extend past the picture).
func (t Template) nominalBox(w, h int, rule ScaleRule) image.Rectangle {
	s := t.scaleFor(w, h, rule)
	bx, by, bw, bh := t.Box.X, t.Box.Y, t.Box.W, t.Box.H
	sw := max(2, int(math.Round(bw*s)))
	sh := max(2, int(math.Round(bh*s)))
	rw, rh := float64(t.RefW), float64(t.RefH)
	var x, y float64
	switch t.Anchor {
	case AnchorTopLeft:
		x, y = bx*s, by*s
	case AnchorTopRight:
		x, y = float64(w)-(rw-bx-bw)*s-float64(sw), by*s
	case AnchorBottomLeft:
		x, y = bx*s, float64(h)-(rh-by-bh)*s-float64(sh)
	case AnchorBottomRight:
		x, y = float64(w)-(rw-bx-bw)*s-float64(sw), float64(h)-(rh-by-bh)*s-float64(sh)
	case AnchorFree:
		x, y = bx*float64(w)/rw, by*float64(h)/rh
	default: // center
		x = float64(w)/2 + (bx+bw/2-rw/2)*s - float64(sw)/2
		y = float64(h)/2 + (by+bh/2-rh/2)*s - float64(sh)/2
	}
	ix, iy := int(math.Round(x)), int(math.Round(y))
	return image.Rect(ix, iy, ix+sw, iy+sh)
}

// placement is where a template was found on a picture.
type placement struct {
	Box   image.Rectangle
	Peak  float64
	Found bool
}

// locate finds t on img.
func locate(img image.Image, t Template) placement {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	rules := []ScaleRule{t.Scale}
	if t.Scale != ScaleFixed {
		other := ScaleWithShortSide
		if t.Scale == ScaleWithShortSide {
			other = ScaleWithWidth
		}
		a, c := t.nominalBox(w, h, t.Scale), t.nominalBox(w, h, other)
		if math.Abs(float64(a.Dx()-c.Dx())) > 0.02*float64(a.Dx()) || math.Abs(float64(a.Dy()-c.Dy())) > 0.02*float64(a.Dy()) {
			rules = append(rules, other)
		}
	}
	alpha := t.alphaPlane()
	best := placement{Peak: -1}
	for _, rule := range rules {
		nb := t.nominalBox(w, h, rule)
		pl := locateAt(img, alpha, nb, t.Anchor == AnchorFree)
		if pl.Peak > best.Peak {
			best = pl
		}
	}
	if t.FromMask {
		if best.Peak < locateMinPeak {
			nb := t.nominalBox(w, h, t.Scale).Intersect(image.Rect(0, 0, w, h))
			best = placement{Box: nb, Peak: best.Peak, Found: !nb.Empty()}
		} else {
			best.Found = true
		}
		return best
	}
	best.Found = best.Peak >= locateMinPeak
	return best
}

func locateAt(img image.Image, alpha *plane, nb image.Rectangle, free bool) placement {
	b := img.Bounds()
	frac := searchFrac
	if free {
		frac = freeFrac
	}
	rx, ry := int(math.Ceil(frac*float64(b.Dx()))), int(math.Ceil(frac*float64(b.Dy())))
	region := image.Rect(nb.Min.X-rx-2, nb.Min.Y-ry-2, nb.Max.X+rx+2, nb.Max.Y+ry+2).Intersect(image.Rect(0, 0, b.Dx(), b.Dy()))
	if region.Empty() || nb.Dx() < 4 || nb.Dy() < 4 {
		return placement{Peak: -1}
	}
	g := edgeMap(regionRGB(img, region.Add(b.Min)).luma())
	tpl := edgeMap(resizePlane(alpha, nb.Dx(), nb.Dy()))
	bx, by, peak := searchNCC(g, tpl, nb.Min.X-region.Min.X, nb.Min.Y-region.Min.Y, rx, ry)
	if peak < -0.5 {
		return placement{Peak: -1}
	}
	x, y := region.Min.X+bx, region.Min.Y+by
	return placement{Box: image.Rect(x, y, x+nb.Dx(), y+nb.Dy()).Add(b.Min), Peak: peak}
}

// anchorFor picks the anchor of a box on a w×h picture: centre when the
// box's centre is within 10 % of the picture's centre, else the nearest
// corner.
func anchorFor(box Rect, w, h int) Anchor {
	cx, cy := box.X+box.W/2, box.Y+box.H/2
	if math.Abs(cx-float64(w)/2) <= 0.1*float64(w) && math.Abs(cy-float64(h)/2) <= 0.1*float64(h) {
		return AnchorCenter
	}
	left := cx < float64(w)/2
	top := cy < float64(h)/2
	switch {
	case left && top:
		return AnchorTopLeft
	case !left && top:
		return AnchorTopRight
	case left:
		return AnchorBottomLeft
	}
	return AnchorBottomRight
}
