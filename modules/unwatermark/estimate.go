package unwatermark

import (
	"context"
	"encoding/json"
	"fmt"
	"image"
	"math"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"toolbox/core"
	"toolbox/core/par"
)

// Learning a logo from a batch (SPEC §4.3 "Find the logo").

const (
	notFoundMessage = "Couldn't isolate a logo; paint over it instead"
	fewHint         = "More pictures give a cleaner logo"
	minQuality      = 0.4
	// refLongSide caps the size the estimate works at.
	refLongSide = 1600
	// analysisLongSide is the size where the logo is first looked for.
	analysisLongSide = 640
	// cropBudget bounds the aligned crops kept in memory.
	cropBudget = 300 << 20
	ringPx     = 12
)

type estimateOutcome struct {
	Tpl       Template
	Found     bool
	Aligned   int
	Sampled   int
	Quality   float64
	Message   string
	Sample    string
	SampleBox Rect
}

func notFound(sampled int, msg string) estimateOutcome {
	if msg == "" {
		msg = notFoundMessage
	}
	return estimateOutcome{Sampled: sampled, Message: msg}
}

type sizedPic struct {
	path string
	size image.Point
}

// estimate learns the logo common to inputs.
func (m *Module) estimate(ctx context.Context, inputs []string, opt EstimateOptions, progress func(float64, string)) (estimateOutcome, error) {
	var progMu sync.Mutex
	report := progress
	progress = func(f float64, msg string) {
		if report != nil {
			progMu.Lock()
			report(f, msg)
			progMu.Unlock()
		}
	}
	n := len(inputs)
	k := min(MaxEstimate, n)
	paths := make([]string, k)
	for i := range paths {
		paths[i] = inputs[min(n-1, int((float64(i)+0.5)*float64(n)/float64(k)))]
	}
	progress(0, "Reading picture sizes")
	type sz struct {
		p  image.Point
		ok bool
	}
	sizes, err := par.Map(ctx, k, 6, func(ctx context.Context, i int) (sz, error) {
		p, err := pictureSize(ctx, paths[i])
		if err != nil {
			if ctx.Err() != nil {
				return sz{}, ctx.Err()
			}
			return sz{}, nil
		}
		return sz{p, true}, nil
	})
	if err != nil {
		return estimateOutcome{}, err
	}
	var pics []sizedPic
	for i, s := range sizes {
		if s.ok {
			pics = append(pics, sizedPic{paths[i], s.p})
		}
	}
	if len(pics) < 2 {
		return notFound(len(pics), "Need at least 2 pictures to learn a logo; paint over it instead"), nil
	}
	// The batch's median size is the reference; pictures of another shape
	// (portrait among landscape) are left out of the estimate. Removal still
	// finds the logo on them by its scale rule.
	byArea := append([]sizedPic(nil), pics...)
	sort.SliceStable(byArea, func(i, j int) bool {
		return byArea[i].size.X*byArea[i].size.Y < byArea[j].size.X*byArea[j].size.Y
	})
	med := byArea[len(byArea)/2].size
	aspect := float64(med.X) / float64(med.Y)
	var group []sizedPic
	for _, p := range pics {
		if math.Abs(float64(p.size.X)/float64(p.size.Y)/aspect-1) <= 0.02 {
			group = append(group, p)
		}
	}
	if len(group) < 2 {
		return notFound(len(pics), ""), nil
	}
	refW, refH := med.X, med.Y
	if long := max(refW, refH); long > refLongSide {
		s := float64(refLongSide) / float64(long)
		refW, refH = max(8, int(math.Round(float64(refW)*s))), max(8, int(math.Round(float64(refH)*s)))
	}
	fa := (max(refW, refH) + analysisLongSide - 1) / analysisLongSide
	aw, ah := max(8, refW/fa), max(8, refH/fa)
	workers := min(4, par.CPUHalf())

	// Pass 1: where. Per-pixel median of the edge map across pictures.
	grads := make([][]uint8, len(group))
	var done atomic.Int64
	err = par.ForEach(ctx, len(group), workers, func(ctx context.Context, i int) error {
		img, err := decodeOriented(ctx, group[i].path)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return nil
		}
		g := edgeMap(resizeImage(img, aw, ah).luma())
		q := make([]uint8, len(g.v))
		for j, v := range g.v {
			q[j] = uint8(min(255, int(v*255+0.5)))
		}
		grads[i] = q
		d := done.Add(1)
		progress(0.4*float64(d)/float64(len(group)), fmt.Sprintf("Looking for the logo (%d of %d)", d, len(group)))
		return nil
	})
	if err != nil {
		return estimateOutcome{}, err
	}
	var valid [][]uint8
	for _, g := range grads {
		if g != nil {
			valid = append(valid, g)
		}
	}
	if len(valid) < 2 {
		return notFound(len(pics), ""), nil
	}
	ma := medianEdge(valid, aw, ah)

	var box image.Rectangle // reference pixels
	if opt.Hint.W > 4 && opt.Hint.H > 4 && opt.HintPath != "" {
		hp, err := pictureSize(ctx, opt.HintPath)
		if err != nil {
			return estimateOutcome{}, err
		}
		sx, sy := float64(refW)/float64(hp.X), float64(refH)/float64(hp.Y)
		box = image.Rect(int(opt.Hint.X*sx), int(opt.Hint.Y*sy), int(math.Ceil((opt.Hint.X+opt.Hint.W)*sx)), int(math.Ceil((opt.Hint.Y+opt.Hint.H)*sy))).Inset(-4)
	} else {
		ab, ok := detectBox(ma)
		if !ok {
			return notFound(len(pics), ""), nil
		}
		box = image.Rect(ab.Min.X*fa, ab.Min.Y*fa, ab.Max.X*fa, ab.Max.Y*fa)
	}
	box = box.Intersect(image.Rect(0, 0, refW, refH))
	if box.Dx() < 8 || box.Dy() < 8 {
		return notFound(len(pics), ""), nil
	}

	// Pass 2: align every picture to the median edge map, keep crops.
	tpl := upsampleRegion(ma, fa, box)
	rx, ry := int(math.Ceil(searchFrac*float64(refW))), int(math.Ceil(searchFrac*float64(refH)))
	ex, ey := max(12, box.Dx()/4)+ringPx, max(12, box.Dy()/4)+ringPx
	crop := image.Rect(box.Min.X-ex, box.Min.Y-ey, box.Max.X+ex, box.Max.Y+ey)
	cw, chh := crop.Dx(), crop.Dy()
	use := group
	if per := cw * chh * 3; per > 0 && len(group)*per > cropBudget {
		use = make([]sizedPic, 0, len(group))
		keep := max(8, cropBudget/per)
		for i := 0; i < keep && i < len(group); i++ {
			use = append(use, group[i*len(group)/min(keep, len(group))])
		}
	}
	type aligned struct {
		pix  []uint8
		peak float64
		path string
	}
	results := make([]*aligned, len(use))
	var tried atomic.Int64
	var peaksMu sync.Mutex
	done.Store(0)
	err = par.ForEach(ctx, len(use), workers, func(ctx context.Context, i int) error {
		img, err := decodeOriented(ctx, use[i].path)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return nil
		}
		tried.Add(1)
		full := resizeImage(img, refW, refH)
		reg := image.Rect(box.Min.X-rx-2, box.Min.Y-ry-2, box.Max.X+rx+2, box.Max.Y+ry+2).Intersect(image.Rect(0, 0, refW, refH))
		lum := newPlane(reg.Dx(), reg.Dy())
		for y := 0; y < lum.h; y++ {
			for x := 0; x < lum.w; x++ {
				o := ((reg.Min.Y+y)*refW + reg.Min.X + x) * 3
				lum.v[y*lum.w+x] = 0.299*full.v[o] + 0.587*full.v[o+1] + 0.114*full.v[o+2]
			}
		}
		bx, by, peak := searchNCC(edgeMap(lum), tpl, box.Min.X-reg.Min.X, box.Min.Y-reg.Min.Y, rx, ry)
		d := done.Add(1)
		progress(0.4+0.5*float64(d)/float64(len(use)), fmt.Sprintf("Aligning pictures (%d of %d)", d, len(use)))
		if peak < alignMinPeak {
			return nil
		}
		dx, dy := reg.Min.X+bx-box.Min.X, reg.Min.Y+by-box.Min.Y
		pix := make([]uint8, cw*chh*3)
		for y := 0; y < chh; y++ {
			sy := min(max(crop.Min.Y+y+dy, 0), refH-1)
			for x := 0; x < cw; x++ {
				sx := min(max(crop.Min.X+x+dx, 0), refW-1)
				o := (sy*refW + sx) * 3
				for c := 0; c < 3; c++ {
					pix[(y*cw+x)*3+c] = uint8(min(255, int(full.v[o+c]*255+0.5)))
				}
			}
		}
		peaksMu.Lock()
		results[i] = &aligned{pix, peak, use[i].path}
		peaksMu.Unlock()
		return nil
	})
	if err != nil {
		return estimateOutcome{}, err
	}
	var stack [][]uint8
	var peakSum, bestPeak float64
	bestPath := ""
	for _, r := range results {
		if r == nil {
			continue
		}
		stack = append(stack, r.pix)
		peakSum += r.peak
		if r.peak > bestPeak {
			bestPeak, bestPath = r.peak, r.path
		}
	}
	sampled := int(tried.Load())
	if len(stack) < 2 {
		return notFound(sampled, ""), nil
	}
	quality := peakSum / float64(len(stack)) * float64(len(stack)) / float64(max(1, sampled))
	progress(0.92, "Isolating the logo")
	mJ, sJ := stackStats(stack, cw, chh)
	alpha, W, ok := solveLogo(mJ, sJ, stack, ringPx)
	if !ok {
		return notFound(sampled, ""), nil
	}
	// Shrink-wrap to where the logo is.
	bounds := image.Rectangle{}
	for y := 0; y < alpha.h; y++ {
		for x := 0; x < alpha.w; x++ {
			if alpha.v[y*alpha.w+x] > 0.05 {
				p := image.Rect(x, y, x+1, y+1)
				if bounds.Empty() {
					bounds = p
				} else {
					bounds = bounds.Union(p)
				}
			}
		}
	}
	if bounds.Empty() || bounds.Dx() < 3 || bounds.Dy() < 3 {
		return notFound(sampled, ""), nil
	}
	bounds = bounds.Inset(-1).Intersect(image.Rect(0, 0, alpha.w, alpha.h))
	logo := image.NewNRGBA(image.Rect(0, 0, bounds.Dx(), bounds.Dy()))
	for y := 0; y < bounds.Dy(); y++ {
		for x := 0; x < bounds.Dx(); x++ {
			a := alpha.v[(bounds.Min.Y+y)*alpha.w+bounds.Min.X+x]
			o := logo.PixOffset(x, y)
			logo.Pix[o] = uint8(W[0]*255 + 0.5)
			logo.Pix[o+1] = uint8(W[1]*255 + 0.5)
			logo.Pix[o+2] = uint8(W[2]*255 + 0.5)
			logo.Pix[o+3] = uint8(a*255 + 0.5)
		}
	}
	refBox := bounds.Add(crop.Min)
	msg := ""
	if len(stack) < 8 {
		quality = math.Min(quality, 0.5)
		msg = fewHint
	}
	wmBox := Rect{X: float64(refBox.Min.X), Y: float64(refBox.Min.Y), W: float64(refBox.Dx()), H: float64(refBox.Dy())}
	t := Template{
		Watermark: Watermark{
			RefW: refW, RefH: refH, Box: wmBox, Anchor: anchorFor(wmBox, refW, refH), Scale: ScaleWithWidth,
			Solid: DefaultSolid, Samples: len(stack), Quality: quality, CreatedAt: time.Now().UnixMilli(),
		},
		Logo: logo,
	}
	out := estimateOutcome{Tpl: t, Found: quality >= minQuality, Aligned: len(stack), Sampled: sampled, Quality: quality, Message: msg}
	if !out.Found {
		return notFound(sampled, ""), nil
	}
	// The sample: the best-aligned picture, with the box where it sits there.
	out.Sample = bestPath
	if img, err := decodeOriented(ctx, bestPath); err == nil {
		pl := locate(img, t)
		bb := pl.Box
		if !pl.Found {
			bb = t.nominalBox(img.Bounds().Dx(), img.Bounds().Dy(), t.Scale)
		}
		out.SampleBox = Rect{X: float64(bb.Min.X), Y: float64(bb.Min.Y), W: float64(bb.Dx()), H: float64(bb.Dy())}
	}
	progress(1, "Found the logo")
	return out, nil
}

// medianEdge is the per-pixel median over the quantised edge maps.
func medianEdge(maps [][]uint8, w, h int) *plane {
	out := newPlane(w, h)
	half := len(maps) / 2
	for i := range out.v {
		var hist [256]uint16
		for _, m := range maps {
			hist[m[i]]++
		}
		acc := 0
		for v := 0; v < 256; v++ {
			acc += int(hist[v])
			if acc > half {
				out.v[i] = float32(v) / 255
				break
			}
		}
	}
	return out
}

// stackStats is the per-pixel, per-channel inter-quartile mean (the middle
// half of the aligned pictures) and standard deviation.
func stackStats(stack [][]uint8, w, h int) (*rgb, *rgb) {
	out, sd := newRGB(w, h), newRGB(w, h)
	n := len(stack)
	lo, hi := n/4, n-n/4
	if hi-lo < 1 {
		lo, hi = 0, n
	}
	var wg sync.WaitGroup
	rows := make(chan int, h)
	for y := 0; y < h; y++ {
		rows <- y
	}
	close(rows)
	for t := 0; t < par.CPUHalf(); t++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for y := range rows {
				for x := 0; x < w*3; x++ {
					idx := y*w*3 + x
					var hist [256]uint16
					for _, s := range stack {
						hist[s[idx]]++
					}
					pos, sum := 0, 0
					for v := 0; v < 256 && pos < hi; v++ {
						c := int(hist[v])
						a, b := max(pos, lo), min(pos+c, hi)
						if b > a {
							sum += (b - a) * v
						}
						pos += c
					}
					out.v[idx] = float32(sum) / float32(hi-lo) / 255
					var s1, s2 float64
					for v := 0; v < 256; v++ {
						c := float64(hist[v])
						s1 += c * float64(v)
						s2 += c * float64(v) * float64(v)
					}
					mean := s1 / float64(n)
					sd.v[idx] = float32(math.Sqrt(math.Max(s2/float64(n)-mean*mean, 0)) / 255)
				}
			}
		}()
	}
	wg.Wait()
	return out, sd
}

// upsampleRegion samples the analysis plane (shrunk by f) over a region of
// the reference image, bilinearly.
func upsampleRegion(ma *plane, f int, r image.Rectangle) *plane {
	out := newPlane(r.Dx(), r.Dy())
	for y := 0; y < out.h; y++ {
		for x := 0; x < out.w; x++ {
			sx := (float64(r.Min.X+x)+0.5)/float64(f) - 0.5
			sy := (float64(r.Min.Y+y)+0.5)/float64(f) - 0.5
			x0, y0 := int(math.Floor(sx)), int(math.Floor(sy))
			fx, fy := float32(sx-float64(x0)), float32(sy-float64(y0))
			out.v[y*out.w+x] = ma.at(x0, y0)*(1-fx)*(1-fy) + ma.at(x0+1, y0)*fx*(1-fy) + ma.at(x0, y0+1)*(1-fx)*fy + ma.at(x0+1, y0+1)*fx*fy
		}
	}
	return out
}

// Run implements core.Module for the estimate companion.
func (e *estimateModule) Run(ctx context.Context, job *core.JobContext) error {
	o, err := core.DecodeOptions[EstimateOptions](job)
	if err != nil {
		return err
	}
	job.SetTitle("Finding the logo")
	out, err := e.m.estimate(ctx, job.Inputs, o, job.Progress)
	if err != nil {
		return err
	}
	return job.SetResult(e.m.estimateResult(out))
}

// estimateResult builds the wire result (and keeps the template as a temp
// when found), shrinking the logo preview until the result fits a job's
// result limit.
func (m *Module) estimateResult(out estimateOutcome) EstimateResult {
	res := EstimateResult{Found: out.Found, Aligned: out.Aligned, Sampled: out.Sampled, Message: out.Message,
		Sample: out.Sample, SampleBox: out.SampleBox}
	if !out.Found {
		return res
	}
	res.TempID = m.store.PutTemp(out.Tpl)
	res.Watermark = out.Tpl.Watermark
	for _, d := range []int{512, 384, 256, 160, 96} {
		res.Watermark.Logo = LogoDataURL(out.Tpl.Logo, d)
		if b, err := json.Marshal(res); err == nil && len(b) < core.MaxResultBytes-2048 {
			break
		}
	}
	return res
}
