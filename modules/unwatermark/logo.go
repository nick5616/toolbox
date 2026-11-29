package unwatermark

import (
	"math"
	"sort"
)

// Isolating the logo from per-pixel statistics (SPEC §4.3 estimate step 3).
//
// Input: mJ, the per-pixel robust mean (inter-quartile) over aligned pictures
// of the observed pixels J = α·W + (1−α)·I. Because a monotone affine map
// keeps order, the same statistic of J is exactly α·W + (1−α)·m_I, where m_I
// is the same statistic of the clean pictures. m_I is smooth, so it is
// recovered from pixels known to be clean (a ring around the logo, then every
// pixel the previous round found to have no logo) by normalised Gaussian
// blur. Then W is the colour that lets one scalar α explain all three
// channels, and α follows.

// solveLogo returns α (same size as mJ, zero in the outer ring), the logo
// colour W and whether a logo was found.
func solveLogo(mJ, sJ *rgb, stack [][]uint8, ring int) (*plane, [3]float32, bool) {
	w, h := mJ.w, mJ.h
	inInterior := func(x, y int) bool { return x >= ring && y >= ring && x < w-ring && y < h-ring }
	if w-2*ring < 4 || h-2*ring < 4 {
		return nil, [3]float32{}, false
	}
	var ch [3]*plane
	for c := range ch {
		ch[c] = mJ.channel(c)
	}
	anchor := newPlane(w, h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			if !inInterior(x, y) {
				anchor.v[y*w+x] = 1
			}
		}
	}
	sigma0 := math.Min(31, math.Max(6, float64(min(w, h)-2*ring)/3))
	var (
		mI    [3]*plane
		W     [3]float32
		alpha *plane
		found bool
	)
	var prevS [3]*plane
	var sCh [3]*plane
	for c := range sCh {
		sCh[c] = sJ.channel(c)
	}
	for it := 0; it < 6; it++ {
		// The field narrows as more clean pixels are known.
		sigma := math.Max(4, sigma0*math.Pow(0.7, float64(it)))
		den := blur(anchor, sigma)
		// Where this round's narrower blur reaches no clean pixel (a hole
		// wider than it), keep the previous, broader estimate.
		field := func(src, prev *plane) *plane {
			num := newPlane(w, h)
			for i := range num.v {
				num.v[i] = src.v[i] * anchor.v[i]
			}
			num = blur(num, sigma)
			m := newPlane(w, h)
			for i := range m.v {
				switch {
				case den.v[i] > 1e-3 || (prev == nil && den.v[i] > 1e-5):
					m.v[i] = num.v[i] / den.v[i]
				case prev != nil:
					m.v[i] = prev.v[i]
				default:
					m.v[i] = src.v[i]
				}
			}
			return m
		}
		var sI [3]*plane
		for c := range mI {
			mI[c] = field(ch[c], mI[c])
			sI[c] = field(sCh[c], prevS[c])
			prevS[c] = sI[c]
		}
		W, found = colourFromVariance(mJ, mI, sJ, sI, ring)
		if alpha != nil {
			if tw, ok := colourFromTwins(stack, alpha, ring); ok {
				W, found = tw.W, true
			}
		}
		if !found {
			W, found = searchW(mJ, mI, ring)
		}
		if !found {
			return nil, W, false
		}
		alpha = alphaFrom(mJ, mI, W)
		for i := range alpha.v {
			x, y := i%w, i/w
			if !inInterior(x, y) {
				alpha.v[i] = 0
			}
		}
		mask := make([]bool, w*h)
		for i, a := range alpha.v {
			mask[i] = a > 0.05
		}
		grown := dilate(mask, w, h, 3)
		for i := range anchor.v {
			x, y := i%w, i/w
			if !inInterior(x, y) || !grown[i] {
				anchor.v[i] = 1
			} else {
				anchor.v[i] = 0
			}
		}
	}
	alpha = smoothAlpha(alpha)
	for i, a := range alpha.v {
		x, y := i%w, i/w
		if !inInterior(x, y) || a < 0.03 {
			alpha.v[i] = 0
		}
	}
	keepMain(alpha)
	return alpha, W, true
}

// keepMain removes opacity noise. The cut-off is a quarter of the logo's
// typical opacity (0.05 to 0.15); pixels above it that form specks much
// smaller than the biggest piece go, and so does any weaker opacity that
// isn't next to what is kept (a faint rim of antialiasing stays).
func keepMain(a *plane) {
	var vals []float32
	for _, v := range a.v {
		if v >= 0.03 {
			vals = append(vals, v)
		}
	}
	if len(vals) == 0 {
		return
	}
	sort.Slice(vals, func(i, j int) bool { return vals[i] < vals[j] })
	cut := min(max(0.25*vals[len(vals)*95/100], 0.05), 0.15)
	hi := make([]bool, len(a.v))
	for i, v := range a.v {
		hi[i] = v >= cut
	}
	lab, boxes := label(dilate(hi, a.w, a.h, 2), a.w, a.h)
	area := make([]int, len(boxes)+1)
	for i, l := range lab {
		if l != 0 && hi[i] {
			area[l]++
		}
	}
	biggest := 0
	for _, n := range area {
		biggest = max(biggest, n)
	}
	kept := make([]bool, len(a.v))
	for i, l := range lab {
		kept[i] = l != 0 && hi[i] && area[l]*4 >= biggest
	}
	near := dilate(kept, a.w, a.h, 1)
	for i := range a.v {
		if !near[i] {
			a.v[i] = 0
		}
	}
}

// colourFromVariance finds the logo colour from the pictures' spread. Mixing
// scales a pixel's spread by (1 − α): σ_J = (1 − α)·σ_I, so α is known
// without knowing W (σ_I comes from clean pixels, like m_I). That pins the
// scale the means alone leave open (a faint white logo and a strong grey one
// look alike in the means). Then m_J − m_I = α(W − m_I) gives W by least
// squares over the pixels with the most signal.
func colourFromVariance(mJ *rgb, mI [3]*plane, sJ *rgb, sI [3]*plane, ring int) ([3]float32, bool) {
	w, h := mJ.w, mJ.h
	// α from the spread alone, lightly blurred so that choosing pixels by it
	// doesn't pick the ones where noise made it large.
	ar := newPlane(w, h)
	for y := ring; y < h-ring; y++ {
		for x := ring; x < w-ring; x++ {
			i := y*w + x
			var rho float64
			for k := 0; k < 3; k++ {
				rho += float64(sJ.v[i*3+k]) / math.Max(float64(sI[k].v[i]), 1e-3)
			}
			ar.v[i] = float32(math.Min(math.Max(1-rho/3, 0), 1))
		}
	}
	ar = blur(ar, 1.5)
	var vals []float32
	for y := ring; y < h-ring; y++ {
		for x := ring; x < w-ring; x++ {
			if v := ar.v[y*w+x]; v > 0.03 {
				vals = append(vals, v)
			}
		}
	}
	if len(vals) < 20 {
		return [3]float32{}, false
	}
	sort.Slice(vals, func(i, j int) bool { return vals[i] < vals[j] })
	cut := 0.6 * vals[len(vals)*9/10]
	if cut < 0.04 {
		return [3]float32{}, false
	}
	var num, den [3]float64
	var asum float64
	var cnt int
	for y := ring; y < h-ring; y++ {
		for x := ring; x < w-ring; x++ {
			i := y*w + x
			a := float64(ar.v[i])
			if float32(a) < cut {
				continue
			}
			for k := 0; k < 3; k++ {
				d := float64(mJ.v[i*3+k] - mI[k].v[i])
				num[k] += a * (d + a*float64(mI[k].v[i]))
				den[k] += a * a
			}
			asum += a
			cnt++
		}
	}
	if cnt < 20 {
		return [3]float32{}, false
	}
	var W [3]float32
	for k := range W {
		W[k] = clamp01(float32(num[k] / den[k]))
	}
	return W, true
}

// alphaFrom solves d = α·w per pixel in least squares, d = mJ − mI and
// w = W − mI, clamped to 0..1.
func alphaFrom(mJ *rgb, mI [3]*plane, W [3]float32) *plane {
	out := newPlane(mJ.w, mJ.h)
	for i := range out.v {
		var num, den float32
		for c := 0; c < 3; c++ {
			d := mJ.v[i*3+c] - mI[c].v[i]
			w := W[c] - mI[c].v[i]
			num += d * w
			den += w * w
		}
		if den < 1e-4 {
			continue
		}
		out.v[i] = clamp01(num / den)
	}
	return out
}

// smoothAlpha is a 3×3 edge-preserving (bilateral) filter.
func smoothAlpha(a *plane) *plane {
	out := newPlane(a.w, a.h)
	const sig = 0.04
	for y := 0; y < a.h; y++ {
		for x := 0; x < a.w; x++ {
			c := a.v[y*a.w+x]
			var s, ws float64
			for dy := -1; dy <= 1; dy++ {
				for dx := -1; dx <= 1; dx++ {
					v := float64(a.at(x+dx, y+dy))
					sp := 1.0
					if dx != 0 || dy != 0 {
						sp = 0.6
					}
					wt := sp * math.Exp(-(v-float64(c))*(v-float64(c))/(2*sig*sig))
					s += wt * v
					ws += wt
				}
			}
			out.v[y*a.w+x] = float32(s / ws)
		}
	}
	return out
}

// wSample is a pixel that carries logo signal.
type wSample struct{ d, m [3]float64 }

// searchW finds the logo colour: the cube colour that lets one α per pixel
// explain the observed difference in all three channels, coarse grid then
// local refinement.
func searchW(mJ *rgb, mI [3]*plane, ring int) ([3]float32, bool) {
	type cand struct {
		i int
		n float64
	}
	var cs []cand
	for y := ring; y < mJ.h-ring; y++ {
		for x := ring; x < mJ.w-ring; x++ {
			i := y*mJ.w + x
			var n float64
			for c := 0; c < 3; c++ {
				d := float64(mJ.v[i*3+c] - mI[c].v[i])
				n += d * d
			}
			cs = append(cs, cand{i, math.Sqrt(n)})
		}
	}
	sort.Slice(cs, func(a, b int) bool { return cs[a].n > cs[b].n })
	cs = cs[:min(len(cs), 2500)]
	if len(cs) < 20 || cs[0].n < 0.02 {
		return [3]float32{}, false
	}
	samples := make([]wSample, 0, len(cs))
	for _, c := range cs {
		if c.n < 0.015 {
			break
		}
		var s wSample
		for k := 0; k < 3; k++ {
			s.m[k] = float64(mI[k].v[c.i])
			s.d[k] = float64(mJ.v[c.i*3+k]) - s.m[k]
		}
		samples = append(samples, s)
	}
	if len(samples) < 20 {
		return [3]float32{}, false
	}
	cost := func(W [3]float64) float64 {
		var total float64
		for _, s := range samples {
			var num, den float64
			var w [3]float64
			for k := 0; k < 3; k++ {
				w[k] = W[k] - s.m[k]
				num += s.d[k] * w[k]
				den += w[k] * w[k]
			}
			if den < 1e-6 {
				total += s.d[0]*s.d[0] + s.d[1]*s.d[1] + s.d[2]*s.d[2]
				continue
			}
			a := math.Min(math.Max(num/den, 0), 1)
			for k := 0; k < 3; k++ {
				r := s.d[k] - a*w[k]
				total += r * r
			}
		}
		return total
	}
	best := [3]float64{}
	bestCost := math.Inf(1)
	for r := 0; r < 16; r++ {
		for g := 0; g < 16; g++ {
			for b := 0; b < 16; b++ {
				W := [3]float64{float64(r) / 15, float64(g) / 15, float64(b) / 15}
				if c := cost(W); c < bestCost {
					best, bestCost = W, c
				}
			}
		}
	}
	for step := 1.0 / 30; step > 1.0/2000; step /= 2 {
		for improved := true; improved; {
			improved = false
			cur := best
			for dr := -1; dr <= 1; dr++ {
				for dg := -1; dg <= 1; dg++ {
					for db := -1; db <= 1; db++ {
						W := [3]float64{cur[0] + float64(dr)*step, cur[1] + float64(dg)*step, cur[2] + float64(db)*step}
						for k := range W {
							W[k] = math.Min(math.Max(W[k], 0), 1)
						}
						if c := cost(W); c < bestCost-1e-12 {
							best, bestCost, improved = W, c, true
						}
					}
				}
			}
		}
	}
	return [3]float32{float32(best[0]), float32(best[1]), float32(best[2])}, true
}
