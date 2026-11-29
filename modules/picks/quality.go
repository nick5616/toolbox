package picks

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"image"
	"image/draw"
	_ "image/jpeg" // decoders for the thumbnail data URLs
	_ "image/png"
	"math"
	"sort"
	"strings"

	"toolbox/core/imaging"
)

// analysisDim is the longest side of the working copy every measure reads.
const analysisDim = 512

// The colour layout is 16 × 16 cells × RGB.
const (
	layoutGrid = 16
	layoutLen  = layoutGrid * layoutGrid * 3
)

// feature is everything one picture contributes to analysis.
type feature struct {
	ok       bool // decoded
	w, h     int  // original pixel size (EXIF-oriented)
	rawFocus float64
	exposure float64
	faces    []Rect
	hash     imaging.DHash
	layout   []float32 // layoutLen values 0..1
	vec      []float32
}

// exposureScore is the Exposure curve: clipped = fraction of pixels with any
// channel <= 2/255 or >= 253/255. Up to 1 % clipped is free (a sun, a lamp, a
// black suit); beyond that every extra percent costs two:
// exposure = 1 - 2·(clipped - 0.01), floored at 0 (a bit over half the frame
// clipped is the worst score).
func exposureScore(clipped float64) float64 {
	return clamp01(1 - 2*math.Max(0, clipped-0.01))
}

func clamp01(v float64) float64 { return math.Min(1, math.Max(0, v)) }

// workingCopy decodes a <= 512 px, EXIF-oriented version of path (HEIC goes
// through the app's converter).
func workingCopy(ctx context.Context, path string) (image.Image, error) {
	url, err := imaging.ThumbUncached(path, analysisDim)
	if err != nil {
		return nil, err
	}
	i := strings.IndexByte(url, ',')
	if i < 0 {
		return nil, fmt.Errorf("unexpected preview for %s", path)
	}
	raw, err := base64.StdEncoding.DecodeString(url[i+1:])
	if err != nil {
		return nil, fmt.Errorf("decode preview: %w", err)
	}
	img, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("decode preview: %w", err)
	}
	return img, ctx.Err()
}

// measure computes one picture's feature. quality=false (Regroup) skips the
// Laplacian, exposure and face work.
func measure(ctx context.Context, d Deps, path string, quality, faces bool) (feature, error) {
	var f feature
	img, err := workingCopy(ctx, path)
	if err != nil {
		return f, err
	}
	nr := toNRGBA(img)
	b := nr.Bounds()
	f.ok = true
	f.w, f.h = b.Dx(), b.Dy()
	if sz, err := imaging.Size(path); err == nil && sz.W > 0 && sz.H > 0 {
		f.w, f.h = sz.W, sz.H
	}
	f.hash = imaging.DHashImage(nr)
	f.layout = colourLayout(nr)
	if !quality {
		return f, nil
	}
	f.exposure = exposureScore(clippedFraction(nr))
	region := centreRect(b)
	if faces && d.Faces != nil {
		if boxes, err := d.Faces(ctx, path); err == nil && len(boxes) > 0 {
			f.faces = boxes
			if r, ok := largestFace(boxes, b); ok {
				region = r
			}
		}
	}
	f.rawFocus = laplacianVariance(nr, region)
	return f, nil
}

func toNRGBA(img image.Image) *image.NRGBA {
	if n, ok := img.(*image.NRGBA); ok && n.Rect.Min == (image.Point{}) {
		return n
	}
	b := img.Bounds()
	n := image.NewNRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(n, n.Bounds(), img, b.Min, draw.Src)
	return n
}

// centreRect is the middle 50 % (25 % margin on every side).
func centreRect(b image.Rectangle) image.Rectangle {
	w, h := b.Dx(), b.Dy()
	return image.Rect(b.Min.X+w/4, b.Min.Y+h/4, b.Max.X-w/4, b.Max.Y-h/4)
}

// largestFace maps the biggest normalised box onto b; faces smaller than 8 px
// on a side are too small to measure.
func largestFace(boxes []Rect, b image.Rectangle) (image.Rectangle, bool) {
	best, area := image.Rectangle{}, 0.0
	for _, r := range boxes {
		a := r.W * r.H
		if a <= area {
			continue
		}
		x0 := b.Min.X + int(math.Round(r.X*float64(b.Dx())))
		y0 := b.Min.Y + int(math.Round(r.Y*float64(b.Dy())))
		x1 := b.Min.X + int(math.Round((r.X+r.W)*float64(b.Dx())))
		y1 := b.Min.Y + int(math.Round((r.Y+r.H)*float64(b.Dy())))
		c := image.Rect(x0, y0, x1, y1).Intersect(b)
		if c.Dx() >= 8 && c.Dy() >= 8 {
			best, area = c, a
		}
	}
	return best, !best.Empty()
}

// laplacianVariance is the variance of the 4-neighbour Laplacian of the
// luminance inside r (a standard sharpness measure). 0 for regions too small.
func laplacianVariance(img *image.NRGBA, r image.Rectangle) float64 {
	r = r.Intersect(img.Bounds())
	if r.Dx() < 3 || r.Dy() < 3 {
		return 0
	}
	w, h := r.Dx(), r.Dy()
	lum := make([]float64, w*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			o := img.PixOffset(r.Min.X+x, r.Min.Y+y)
			p := img.Pix[o : o+3 : o+3]
			lum[y*w+x] = 0.299*float64(p[0]) + 0.587*float64(p[1]) + 0.114*float64(p[2])
		}
	}
	var sum, sum2 float64
	n := 0
	for y := 1; y < h-1; y++ {
		for x := 1; x < w-1; x++ {
			l := lum[(y-1)*w+x] + lum[(y+1)*w+x] + lum[y*w+x-1] + lum[y*w+x+1] - 4*lum[y*w+x]
			sum += l
			sum2 += l * l
			n++
		}
	}
	if n == 0 {
		return 0
	}
	mean := sum / float64(n)
	return sum2/float64(n) - mean*mean
}

// clippedFraction is the share of pixels with any channel <= 2 or >= 253.
func clippedFraction(img *image.NRGBA) float64 {
	b := img.Bounds()
	n, clipped := 0, 0
	for y := b.Min.Y; y < b.Max.Y; y++ {
		o := img.PixOffset(b.Min.X, y)
		for x := 0; x < b.Dx(); x++ {
			p := img.Pix[o+x*4 : o+x*4+3 : o+x*4+3]
			if p[0] <= 2 || p[1] <= 2 || p[2] <= 2 || p[0] >= 253 || p[1] >= 253 || p[2] >= 253 {
				clipped++
			}
			n++
		}
	}
	if n == 0 {
		return 0
	}
	return float64(clipped) / float64(n)
}

// colourLayout averages the picture over a 16 × 16 grid (RGB, 0..1).
func colourLayout(img *image.NRGBA) []float32 {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	out := make([]float32, layoutLen)
	if w == 0 || h == 0 {
		return out
	}
	var sum [layoutLen]float64
	var cnt [layoutGrid * layoutGrid]float64
	for y := 0; y < h; y++ {
		cy := y * layoutGrid / h
		for x := 0; x < w; x++ {
			cx := x * layoutGrid / w
			o := img.PixOffset(b.Min.X+x, b.Min.Y+y)
			cell := cy*layoutGrid + cx
			sum[cell*3] += float64(img.Pix[o])
			sum[cell*3+1] += float64(img.Pix[o+1])
			sum[cell*3+2] += float64(img.Pix[o+2])
			cnt[cell]++
		}
	}
	for c := 0; c < layoutGrid*layoutGrid; c++ {
		if cnt[c] == 0 {
			continue
		}
		for k := 0; k < 3; k++ {
			out[c*3+k] = float32(sum[c*3+k] / cnt[c] / 255)
		}
	}
	return out
}

// layoutDistance is the mean absolute difference of two layouts (0..1).
func layoutDistance(a, b []float32) float64 {
	if len(a) != len(b) || len(a) == 0 {
		return 1
	}
	var s float64
	for i := range a {
		s += math.Abs(float64(a[i] - b[i]))
	}
	return s / float64(len(a))
}

// normalizeFocus maps raw sharpness (variance) to 0..1 across the batch:
// log(1+variance) through its 5th..95th percentile. Fewer than two usable
// pictures, or no spread, gives 0.5. Pictures that couldn't be read stay -1.
func normalizeFocus(raw []float64, valid []bool) []float64 {
	out := make([]float64, len(raw))
	vals := []float64{}
	for i, v := range raw {
		out[i] = -1
		if valid[i] {
			vals = append(vals, math.Log1p(math.Max(0, v)))
		}
	}
	sort.Float64s(vals)
	lo, hi := 0.0, 0.0
	if len(vals) > 0 {
		lo = vals[int(math.Round(float64(len(vals)-1)*0.05))]
		hi = vals[int(math.Round(float64(len(vals)-1)*0.95))]
	}
	for i, v := range raw {
		if !valid[i] {
			continue
		}
		if len(vals) < 2 || hi-lo < 1e-9 {
			out[i] = 0.5
			continue
		}
		out[i] = clamp01((math.Log1p(math.Max(0, v)) - lo) / (hi - lo))
	}
	return out
}

func cosine(a, b []float32) float64 {
	if len(a) != len(b) || len(a) == 0 {
		return 0
	}
	var dot, na, nb float64
	for i := range a {
		dot += float64(a[i]) * float64(b[i])
		na += float64(a[i]) * float64(a[i])
		nb += float64(b[i]) * float64(b[i])
	}
	if na == 0 || nb == 0 {
		return 0
	}
	return dot / math.Sqrt(na*nb)
}
