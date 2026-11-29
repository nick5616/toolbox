package unwatermark

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"

	"toolbox/core"
)

// Taking a located logo out of one picture (SPEC §4.3 "Remove" steps 2-6).

// remover holds what removal needs from the module.
type remover struct {
	canFill bool
	inpaint func(ctx context.Context, image, mask, outDir string) (string, error)
}

// removal is one picture's outcome.
type removal struct {
	Found bool
	Peak  float64
	Box   image.Rectangle
	Score float64
	// Filled: some pixels were inpainted. FillSkipped: some pixels needed
	// inpainting but it isn't available (they were un-blended instead).
	Filled      bool
	FillSkipped bool
	K           float64
}

const (
	clipLo, clipHi = -0.02, 1.02
	// unblendCap is the highest kα an un-blend divides by.
	unblendCap = 0.95
)

// templateColour is the logo colour plane at the logo's own size.
func (t Template) colourRGB() *rgb {
	b := t.Logo.Bounds()
	r := newRGB(b.Dx(), b.Dy())
	for y := 0; y < b.Dy(); y++ {
		for x := 0; x < b.Dx(); x++ {
			c := t.Logo.NRGBAAt(b.Min.X+x, b.Min.Y+y)
			o := (y*r.w + x) * 3
			r.v[o], r.v[o+1], r.v[o+2] = float32(c.R)/255, float32(c.G)/255, float32(c.B)/255
		}
	}
	return r
}

// removeLogo locates t on img and removes it in place (only pixels the logo
// touches change).
func (rm remover) removeLogo(ctx context.Context, img *image.NRGBA, t Template, o Options, workDir string) (removal, error) {
	pl := locate(img, t)
	if !pl.Found {
		return removal{Peak: pl.Peak}, nil
	}
	b := img.Bounds()
	box := pl.Box.Intersect(b)
	if box.Dx() < 3 || box.Dy() < 3 {
		return removal{Peak: pl.Peak}, nil
	}
	res := removal{Found: true, Peak: pl.Peak, Box: box}
	pad := min(max(min(box.Dx(), box.Dy())/6, 6), 24)
	reg := box.Inset(-pad).Intersect(b)
	rw, rh := reg.Dx(), reg.Dy()
	J := regionRGB(img, reg)

	// Opacity and colour over the region.
	A := newPlane(rw, rh)
	Wc := newRGB(rw, rh)
	ab := resizePlane(t.alphaPlane(), box.Dx(), box.Dy())
	cb := resizeRGB(t.colourRGB(), box.Dx(), box.Dy())
	ox, oy := box.Min.X-reg.Min.X, box.Min.Y-reg.Min.Y
	for y := 0; y < rh; y++ {
		for x := 0; x < rw; x++ {
			bx, by := x-ox, y-oy
			if bx < 0 || by < 0 || bx >= box.Dx() || by >= box.Dy() {
				continue
			}
			A.v[y*rw+x] = ab.v[by*ab.w+bx]
			copy(Wc.v[(y*rw+x)*3:], cb.v[(by*cb.w+bx)*3:(by*cb.w+bx)*3+3])
		}
	}

	solid := o.Solid
	if solid <= 0 {
		solid = t.Solid
	}
	if solid <= 0 {
		solid = DefaultSolid
	}
	fillOnly := o.Method == MethodFill || t.FromMask
	if fillOnly && !rm.canFill {
		return res, core.ValidationError("Filling needs the Image tools pack (the inpainting model). Install it, or choose Un-blend only.", nil)
	}
	allowFill := rm.canFill && o.Method != MethodUnblend

	R := &rgb{w: rw, h: rh, v: append([]float32(nil), J.v...)}
	fill := make([]bool, rw*rh)
	unblended := make([]bool, rw*rh)
	strong := float32(0.05)
	if t.FromMask {
		strong = 0.5
	}
	if fillOnly {
		for i, a := range A.v {
			fill[i] = a > strong
		}
	} else {
		k := strengthSearch(J, A, Wc, o.Strength, solid)
		res.K = k
		// A few clipped pixels (JPEG noise on a see-through logo) aren't worth
		// a fill: they're clamped instead, unless the logo has solid parts or
		// clipping is widespread.
		logoPx, solidPx, clipPx := 0, 0, 0
		clipOnly := make([]bool, len(A.v))
		pxAll := make([]float32, len(A.v)*3)
		for i, a0 := range A.v {
			if a0 <= 0.003 {
				continue
			}
			a := float32(k) * a0
			var px [3]float32
			clip := false
			ac := min(a, unblendCap)
			for c := 0; c < 3; c++ {
				v := (J.v[i*3+c] - ac*Wc.v[i*3+c]) / (1 - ac)
				if v < clipLo || v > clipHi {
					clip = true
				}
				px[c] = clamp01(v)
			}
			logoPx++
			copy(pxAll[i*3:], px[:])
			isSolid := a >= float32(solid)
			if isSolid {
				solidPx++
			} else if clip {
				clipPx++
				clipOnly[i] = true
			}
			wantFill := isSolid || clip
			if o.Method == MethodUnblend {
				wantFill = false
			}
			switch {
			case wantFill && allowFill:
				fill[i] = true
			case wantFill:
				res.FillSkipped = true
				fallthrough
			default:
				copy(R.v[i*3:], px[:])
				unblended[i] = true
			}
		}
		if allowFill && solidPx == 0 && clipPx < max(25, logoPx/200) {
			for i, c := range clipOnly {
				if c && fill[i] {
					fill[i] = false
					copy(R.v[i*3:], pxAll[i*3:i*3+3])
					unblended[i] = true
				}
			}
		}
		anyFillYet := false
		for _, f := range fill {
			if f {
				anyFillYet = true
				break
			}
		}
		if allowFill && o.CleanEdges && anyFillYet {
			cleanEdgeBand(R, A, fill)
		}
	}

	// Write the un-blended pixels, then fill.
	for i := range unblended {
		if !unblended[i] {
			continue
		}
		x, y := reg.Min.X+i%rw, reg.Min.Y+i/rw
		p := img.PixOffset(x, y)
		for c := 0; c < 3; c++ {
			img.Pix[p+c] = uint8(R.v[i*3+c]*255 + 0.5)
		}
	}
	anyFill := false
	for _, f := range fill {
		if f {
			anyFill = true
			break
		}
	}
	if anyFill {
		if err := rm.fill(ctx, img, reg, dilate(fill, rw, rh, 2), workDir); err != nil {
			return res, err
		}
		res.Filled = true
	}
	res.Score = cleanScore(J, regionRGB(img, reg), A)
	return res, nil
}

// strengthSearch finds the k that leaves the least edge energy inside the
// logo: leftover logo leaves edges, removing too much leaves inverted ones.
func strengthSearch(J *rgb, A *plane, Wc *rgb, strength, solid float64) float64 {
	kmax := strength * 1.3
	var eval []bool
	n := 0
	eval = make([]bool, len(A.v))
	for i, a := range A.v {
		if a > 0.03 && float64(a)*kmax < solid {
			eval[i] = true
			n++
		}
	}
	if n < 20 {
		return strength
	}
	best, bestE, baseE := strength, math.Inf(1), math.Inf(1)
	I := newRGB(J.w, J.h)
	lum := newPlane(J.w, J.h)
	const steps = 12
	for s := 0; s <= steps; s++ {
		k := strength * (0.7 + 0.6*float64(s)/steps)
		for i := range A.v {
			a := float32(k) * A.v[i]
			if a <= 0.003 || float64(a) >= solid {
				copy(I.v[i*3:], J.v[i*3:i*3+3])
			} else {
				for c := 0; c < 3; c++ {
					I.v[i*3+c] = clamp01((J.v[i*3+c] - a*Wc.v[i*3+c]) / (1 - a))
				}
			}
			lum.v[i] = 0.299*I.v[i*3] + 0.587*I.v[i*3+1] + 0.114*I.v[i*3+2]
		}
		g := sobel(lum)
		var e float64
		for i, ok := range eval {
			if ok {
				// Un-blending scales the picture's own edges by 1/(1−kα);
				// undo that so a bigger k isn't penalised for it.
				s := (1 - k*float64(A.v[i])) * float64(g.v[i])
				e += s * s
			}
		}
		if s == steps/2 {
			baseE = e
		}
		if e < bestE {
			best, bestE = k, e
		}
	}
	// The curve is shallow near its bottom; only leave the nominal strength
	// for a clear improvement.
	if bestE > 0.93*baseE {
		return strength
	}
	return best
}

// cleanEdgeBand marks for filling the pixels along the logo's outline whose
// edge energy is more than twice the surrounding median (SPEC step 5).
func cleanEdgeBand(R *rgb, A *plane, fill []bool) {
	w, h := A.w, A.h
	mask := make([]bool, w*h)
	any := false
	for i, a := range A.v {
		mask[i] = a > 0.05
		any = any || mask[i]
	}
	if !any {
		return
	}
	outer := dilate(mask, w, h, 1)
	inner := erode(mask, w, h, 1)
	far := dilate(mask, w, h, 4)
	g := sobel(R.luma())
	var ring []float32
	for i := range g.v {
		if !far[i] {
			ring = append(ring, g.v[i]*g.v[i])
		}
	}
	thr := 2 * float64(median(ring))
	if thr < 0.002 {
		thr = 0.002
	}
	flag := make([]bool, w*h)
	for i := range g.v {
		if outer[i] && !inner[i] && float64(g.v[i])*float64(g.v[i]) > thr {
			flag[i] = true
		}
	}
	flag = dilate(flag, w, h, 1)
	for i, f := range flag {
		if f && outer[i] {
			fill[i] = true
		}
	}
}

// cleanScore is 1 when the logo's edges are gone from the result and falls
// toward 0 as they stay. It compares how much the picture's edge map still
// follows the logo's outline (normalised cross-correlation inside the logo)
// before and after, so a picture whose own content has edges under the logo
// isn't marked down for them.
func cleanScore(before, after *rgb, A *plane) float64 {
	w, h := A.w, A.h
	mask := make([]bool, w*h)
	any := false
	for i, a := range A.v {
		mask[i] = a > 0.05
		any = any || mask[i]
	}
	if !any {
		return 1
	}
	mask = dilate(mask, w, h, 2)
	L := edgeMap(A)
	vb := maskedNCC(edgeMap(before.luma()), L, mask)
	va := maskedNCC(edgeMap(after.luma()), L, mask)
	const base = 0.05
	if vb < base+0.05 {
		return 1
	}
	return math.Min(1, math.Max(0, 1-(va-base)/(vb-base)))
}

func maskedNCC(a, b *plane, mask []bool) float64 {
	var n, sa, sb, saa, sbb, sab float64
	for i, ok := range mask {
		if !ok {
			continue
		}
		x, y := float64(a.v[i]), float64(b.v[i])
		n++
		sa += x
		sb += y
		saa += x * x
		sbb += y * y
		sab += x * y
	}
	if n < 4 {
		return 0
	}
	va, vb := saa-sa*sa/n, sbb-sb*sb/n
	if va < 1e-9 || vb < 1e-9 {
		return 0
	}
	return (sab - sa*sb/n) / math.Sqrt(va*vb)
}

// fill inpaints the masked pixels (region coordinates) of img: a crop around
// them, with context, goes to the engine and only masked pixels are taken
// back.
func (rm remover) fill(ctx context.Context, img *image.NRGBA, reg image.Rectangle, mask []bool, workDir string) error {
	rw := reg.Dx()
	bb := image.Rectangle{}
	for i, m := range mask {
		if m {
			p := image.Pt(reg.Min.X+i%rw, reg.Min.Y+i/rw)
			r := image.Rectangle{Min: p, Max: p.Add(image.Pt(1, 1))}
			if bb.Empty() {
				bb = r
			} else {
				bb = bb.Union(r)
			}
		}
	}
	if bb.Empty() {
		return nil
	}
	crop := bb.Inset(-64).Intersect(img.Bounds())
	cw, ch := crop.Dx(), crop.Dy()
	in := image.NewNRGBA(image.Rect(0, 0, cw, ch))
	for y := 0; y < ch; y++ {
		copy(in.Pix[y*in.Stride:y*in.Stride+cw*4], img.Pix[img.PixOffset(crop.Min.X, crop.Min.Y+y):])
		for x := 0; x < cw; x++ {
			in.Pix[y*in.Stride+x*4+3] = 255
		}
	}
	mk := image.NewGray(image.Rect(0, 0, cw, ch))
	for i, m := range mask {
		if !m {
			continue
		}
		x, y := reg.Min.X+i%rw-crop.Min.X, reg.Min.Y+i/rw-crop.Min.Y
		if x >= 0 && y >= 0 && x < cw && y < ch {
			mk.SetGray(x, y, color.Gray{Y: 255})
		}
	}
	dir := filepath.Join(workDir, "fill")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("create fill dir: %w", err)
	}
	inPath, maskPath := filepath.Join(dir, "in.png"), filepath.Join(dir, "mask.png")
	if err := writePNG(inPath, in); err != nil {
		return err
	}
	if err := writePNG(maskPath, mk); err != nil {
		return err
	}
	outPath, err := rm.inpaint(ctx, inPath, maskPath, filepath.Join(dir, "out"))
	if err != nil {
		return err
	}
	f, err := os.Open(outPath)
	if err != nil {
		return fmt.Errorf("open inpainted picture: %w", err)
	}
	defer f.Close()
	out, _, err := image.Decode(f)
	if err != nil {
		return fmt.Errorf("decode inpainted picture: %w", err)
	}
	if out.Bounds().Dx() != cw || out.Bounds().Dy() != ch {
		return core.Errorf(core.CodeToolFailed, "The fill came back at the wrong size").WithCause(fmt.Errorf("got %v, want %dx%d", out.Bounds().Size(), cw, ch))
	}
	ob := out.Bounds()
	for y := 0; y < ch; y++ {
		for x := 0; x < cw; x++ {
			if mk.GrayAt(x, y).Y == 0 {
				continue
			}
			c := color.NRGBAModel.Convert(out.At(ob.Min.X+x, ob.Min.Y+y)).(color.NRGBA)
			p := img.PixOffset(crop.Min.X+x, crop.Min.Y+y)
			img.Pix[p], img.Pix[p+1], img.Pix[p+2] = c.R, c.G, c.B
		}
	}
	return nil
}

func writePNG(path string, img image.Image) error {
	var buf bytes.Buffer
	if err := (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(&buf, img); err != nil {
		return fmt.Errorf("encode png: %w", err)
	}
	if err := os.WriteFile(path, buf.Bytes(), 0o644); err != nil {
		return fmt.Errorf("write %s: %w", path, err)
	}
	return nil
}
