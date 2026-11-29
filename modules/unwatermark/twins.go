package unwatermark

import "sort"

// twinFit is what regression across pictures says about the logo.
type twinFit struct {
	W     [3]float32
	Alpha float64 // mean opacity over the strong logo pixels
}

// colourFromTwins finds the logo colour (and its opacity level) by
// regression across pictures, without the smooth clean-field estimates. For
// a logo pixel p and a clean "twin" q a few pixels away, J_k(p) − J_k(q) ≈
// α·W − α·J_k(q) over the aligned pictures k, so a line fitted to
// (J_k(q), J_k(p) − J_k(q)) has slope −α and intercept α·W, whatever the
// pictures' content. alpha is the current opacity estimate (it picks the logo
// pixels and the clean ones).
//
// Neighbouring pixels aren't identical, which tilts the line. The same
// regression between two clean pixels at the same offset (q and q + offset)
// measures that tilt (slope γ, intercept ε), and the logo fit is corrected:
// slope = −α(1+γ) + γ, intercept = αW + (1−α)ε.
func colourFromTwins(stack [][]uint8, alpha *plane, ring int) (twinFit, bool) {
	w, h := alpha.w, alpha.h
	if len(stack) < 6 {
		return twinFit{}, false
	}
	var vals []float32
	body := make([]bool, w*h)
	for i, a := range alpha.v {
		if a > 0.05 {
			body[i] = true
			vals = append(vals, a)
		}
	}
	if len(vals) < 50 {
		return twinFit{}, false
	}
	sort.Slice(vals, func(i, j int) bool { return vals[i] < vals[j] })
	strong := 0.6 * vals[len(vals)*9/10]
	clean := invert(dilate(body, w, h, 2))
	inside := func(x, y int) bool { return x >= ring && y >= ring && x < w-ring && y < h-ring }

	var fit twinFit
	var b0Sum [3]float64
	var aSum float64
	strongN := 0
	for y := ring; y < h-ring; y++ {
		for x := ring; x < w-ring; x++ {
			i := y*w + x
			if alpha.v[i] < strong {
				continue
			}
			var q, c = -1, -1
		search:
			for r := 3; r <= 8; r++ {
				for dy := -r; dy <= r; dy++ {
					for dx := -r; dx <= r; dx++ {
						if max(abs(dx), abs(dy)) != r {
							continue
						}
						qx, qy := x+dx, y+dy
						cx, cy := qx+dx, qy+dy // the calibration twin: same offset again
						if inside(qx, qy) && inside(cx, cy) && clean[qy*w+qx] && clean[cy*w+cx] {
							q, c = qy*w+qx, cy*w+cx
							break search
						}
					}
				}
			}
			if q < 0 {
				continue
			}
			b0, b1, ok := regress(stack, i, q)
			if !ok {
				continue
			}
			c0, c1, ok := regress(stack, q, c)
			if !ok {
				continue
			}
			var a float64
			for k := 0; k < 3; k++ {
				a += (c1[k] - b1[k]) / (1 + c1[k]) / 3
			}
			if a < 0.02 || a > 1.2 {
				continue
			}
			if alpha.v[i] >= strong {
				for k := 0; k < 3; k++ {
					b0Sum[k] += b0[k] - (1-a)*c0[k]
				}
				aSum += a
				strongN++
			}
		}
	}
	if strongN < 50 || aSum <= 0 {
		return twinFit{}, false
	}
	for c := range fit.W {
		fit.W[c] = clamp01(float32(b0Sum[c] / aSum))
	}
	fit.Alpha = aSum / float64(strongN)
	return fit, true
}

// regress fits, per channel, J(p) − J(q) = b0 + b1·J(q) across the pictures.
func regress(stack [][]uint8, p, q int) (b0, b1 [3]float64, ok bool) {
	fn := float64(len(stack))
	for c := 0; c < 3; c++ {
		var su, sd, suu, sud float64
		for _, s := range stack {
			u := float64(s[q*3+c]) / 255
			d := float64(s[p*3+c])/255 - u
			su += u
			sd += d
			suu += u * u
			sud += u * d
		}
		vu := suu - su*su/fn
		if vu/fn < 0.03*0.03 {
			return b0, b1, false
		}
		b1[c] = (sud - su*sd/fn) / vu
		b0[c] = sd/fn - b1[c]*su/fn
	}
	return b0, b1, true
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
