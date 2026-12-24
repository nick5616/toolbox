package loose

import "math"

// Small signal measures on mono float32 at any rate.

func peakOf(x []float32) float64 {
	p := 0.0
	for _, s := range x {
		if v := math.Abs(float64(s)); v > p {
			p = v
		}
	}
	return p
}

func rmsOf(x []float32) float64 {
	if len(x) == 0 {
		return 0
	}
	sum := 0.0
	for _, s := range x {
		sum += float64(s) * float64(s)
	}
	return math.Sqrt(sum / float64(len(x)))
}

func db(v float64) float64 { return 20 * math.Log10(v+1e-9) }

// fft is an in-place radix-2 transform; len(re) is a power of two.
func fft(re, im []float64) {
	n := len(re)
	for i, j := 1, 0; i < n; i++ {
		bit := n >> 1
		for ; j&bit != 0; bit >>= 1 {
			j ^= bit
		}
		j |= bit
		if i < j {
			re[i], re[j] = re[j], re[i]
			im[i], im[j] = im[j], im[i]
		}
	}
	for size := 2; size <= n; size <<= 1 {
		ws, wc := math.Sincos(-2 * math.Pi / float64(size))
		for a := 0; a < n; a += size {
			cr, ci := 1.0, 0.0
			for k := a; k < a+size/2; k++ {
				h := k + size/2
				tr, ti := re[h]*cr-im[h]*ci, re[h]*ci+im[h]*cr
				re[h], im[h] = re[k]-tr, im[k]-ti
				re[k], im[k] = re[k]+tr, im[k]+ti
				cr, ci = cr*wc-ci*ws, cr*ws+ci*wc
			}
		}
	}
}

const (
	frame = 2048
	nBand = 24
)

// spectrum is what a stretch sounds like: the share of its energy in ranges
// and a 24 band picture for telling two cuts apart.
type spectrum struct {
	bands                     [nBand]float64 // dB under the loudest band, floored at -60
	sub, low, mid, pres, high float64        // <150, 150–400, 400–2.5k, 2.5–6k, >6k
	centroid, flat            float64
}

func look(x []float32, rate int) spectrum {
	var s spectrum
	power := make([]float64, frame/2)
	re, im := make([]float64, frame), make([]float64, frame)
	for at, n := 0, 0; n < 8 && at < len(x); at, n = at+frame/2, n+1 {
		for i := range re {
			re[i], im[i] = 0, 0
			if at+i < len(x) {
				// a window that keeps the attack: only the end is tapered
				w := 1.0
				if i > frame*3/4 {
					w = 0.5 + 0.5*math.Cos(math.Pi*float64(i-frame*3/4)/float64(frame/4))
				}
				if at > 0 {
					w = 0.5 - 0.5*math.Cos(2*math.Pi*float64(i)/float64(frame))
				}
				re[i] = float64(x[at+i]) * w
			}
		}
		fft(re, im)
		for i := 1; i < frame/2; i++ {
			power[i] += re[i]*re[i] + im[i]*im[i]
		}
	}
	all, cen, logSum, lin, count := 0.0, 0.0, 0.0, 0.0, 0
	var band [nBand]float64
	for i := 1; i < frame/2; i++ {
		f := float64(i) * float64(rate) / frame
		p := power[i]
		all += p
		cen += f * p
		switch {
		case f < 150:
			s.sub += p
		case f < 400:
			s.low += p
		case f < 2500:
			s.mid += p
		case f < 6000:
			s.pres += p
		default:
			s.high += p
		}
		b := int(math.Log(math.Max(f, 30)/30) / math.Log(16000.0/30) * nBand)
		band[min(nBand-1, max(0, b))] += p
		if f > 100 && f < 10000 {
			logSum += math.Log(p + 1e-12)
			lin += p
			count++
		}
	}
	if all <= 0 {
		return s
	}
	s.sub, s.low, s.mid, s.pres, s.high = s.sub/all, s.low/all, s.mid/all, s.pres/all, s.high/all
	s.centroid = cen / all
	if count > 0 && lin > 0 {
		s.flat = math.Exp(logSum/float64(count)) / (lin / float64(count))
	}
	top := 0.0
	for _, v := range band {
		top = math.Max(top, v)
	}
	for i, v := range band {
		s.bands[i] = math.Max(-60, 10*math.Log10(v/top+1e-12))
	}
	return s
}

// envelope is the peak of every step of ms milliseconds.
func envelope(x []float32, rate int, ms float64) ([]float64, int) {
	step := max(1, int(float64(rate)*ms/1000))
	out := make([]float64, 0, len(x)/step+1)
	for a := 0; a < len(x); a += step {
		out = append(out, peakOf(x[a:min(len(x), a+step)]))
	}
	return out, step
}

// onsets finds where something new starts, in samples.
func onsets(x []float32, rate int) []int {
	step := rate / 200 // 5 ms
	n := len(x) / step
	full, high := make([]float64, n), make([]float64, n)
	for i := range n {
		var f, h float64
		for k := i * step; k < (i+1)*step; k++ {
			v := float64(x[k])
			d := v
			if k > 0 {
				d -= float64(x[k-1])
			}
			f += v * v
			h += d * d
		}
		full[i], high[i] = math.Sqrt(f/float64(step)), math.Sqrt(h/float64(step))
	}
	before := func(e []float64, i int) float64 {
		s := 0.0
		for k := max(0, i-6); k < i; k++ {
			s += e[k]
		}
		return s / 6
	}
	var out []int
	last := -100
	for i := 1; i < n; i++ {
		rise := math.Max(db(full[i])-db(before(full, i)), db(high[i])-db(before(high, i)))
		if rise > 7 && full[i] > 0.008 && i-last > 12 {
			out = append(out, i*step)
			last = i
		}
	}
	return out
}

// attack moves a rough onset to the sample the sound starts on, stepped back
// to the zero crossing inside the millisecond before it.
func attack(x []float32, rate, at int) int {
	ms := rate / 1000
	a, b := max(0, at-15*ms), min(len(x), at+40*ms)
	if b <= a {
		return at
	}
	p := peakOf(x[a:b])
	pre := rmsOf(x[max(0, a-20*ms):a])
	thr := math.Max(0.08*p, math.Min(3*pre, 0.3*p))
	i := a
	for i < b && math.Abs(float64(x[i])) < thr {
		i++
	}
	if i >= b {
		return at
	}
	// back to where it was still quiet
	quiet := math.Max(0.02*p, math.Min(1.5*pre, 0.15*p))
	for k := i; k > max(0, i-3*ms); k-- {
		if peakOf(x[max(0, k-ms/2):k]) <= quiet {
			i = k
			break
		}
	}
	best := i
	for k := i; k > max(1, i-ms); k-- {
		if (x[k-1] <= 0) != (x[k] <= 0) || x[k] == 0 {
			return k
		}
		if math.Abs(float64(x[k])) < math.Abs(float64(x[best])) {
			best = k
		}
	}
	return best
}

// pitch is the fundamental of a stretch by the normalised difference of its
// lags, and how sure that is (0..1).
func pitch(x []float32, rate int, lo, hi float64) (float64, float64) {
	dec := max(1, rate/11025)
	y := make([]float64, 0, len(x)/dec)
	for a := 0; a+dec <= len(x); a += dec {
		s := 0.0
		for _, v := range x[a : a+dec] {
			s += float64(v)
		}
		y = append(y, s/float64(dec))
	}
	r := float64(rate) / float64(dec)
	minL, maxL := int(r/hi), min(int(r/lo)+1, len(y)/2)
	if maxL <= minL+2 {
		return 0, 0
	}
	score := make([]float64, maxL+1)
	best := 0.0
	for l := minL; l <= maxL; l++ {
		var c, e float64
		for i := 0; i+l < len(y); i++ {
			c += y[i] * y[i+l]
			e += y[i]*y[i] + y[i+l]*y[i+l]
		}
		if e > 0 {
			score[l] = 2 * c / e
		}
		best = math.Max(best, score[l])
	}
	for l := minL + 1; l < maxL; l++ {
		if score[l] >= 0.93*best && score[l] >= score[l-1] && score[l] >= score[l+1] {
			d := score[l-1] - 2*score[l] + score[l+1]
			shift := 0.0
			if d < 0 {
				shift = 0.5 * (score[l-1] - score[l+1]) / d
			}
			return r / (float64(l) + shift), score[l]
		}
	}
	return 0, 0
}
