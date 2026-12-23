package loopkit

import (
	"math"

	"toolbox/modules/loopkit/material"
)

// biquad runs one RBJ filter over both sides, in place.
func biquad(p material.PCM, kind string, hz, q float64) material.PCM {
	w := 2 * math.Pi * math.Min(hz, material.Rate*0.45) / material.Rate
	alpha, cos := math.Sin(w)/(2*q), math.Cos(w)
	var b0, b1, b2 float64
	switch kind {
	case "low":
		b0, b1, b2 = (1-cos)/2, 1-cos, (1-cos)/2
	case "high":
		b0, b1, b2 = (1+cos)/2, -(1 + cos), (1+cos)/2
	default: // band
		b0, b1, b2 = alpha, 0, -alpha
	}
	a0, a1, a2 := 1+alpha, -2*cos, 1-alpha
	for c := range 2 {
		var x1, x2, y1, y2 float64
		for i, x := range p[c] {
			y := (b0*x + b1*x1 + b2*x2 - a1*y1 - a2*y2) / a0
			x2, x1, y2, y1 = x1, x, y1, y
			p[c][i] = y
		}
	}
	return p
}

func silence(n int) material.PCM { return material.PCM{make([]float64, n), make([]float64, n)} }

func clone(p material.PCM) material.PCM {
	var out material.PCM
	for c := range 2 {
		out[c] = append([]float64(nil), p[c]...)
	}
	return out
}

// mixAt adds src into dst from frame `at`, going round the end so loops stay seamless.
func mixAt(dst, src material.PCM, at int, gain float64) {
	n := dst.Len()
	if n == 0 {
		return
	}
	for c := range 2 {
		for i, v := range src[c] {
			dst[c][((at+i)%n+n)%n] += v * gain
		}
	}
}

// normal scales to a peak level.
func normal(p material.PCM, peak float64) material.PCM {
	if m := p.Peak(); m > 1e-6 {
		p.Gain(peak / m)
	}
	return p
}

// read samples a mono buffer at a fractional position.
func read(x []float64, pos float64) float64 {
	i := int(pos)
	if i < 0 || i+1 >= len(x) {
		return 0
	}
	f := pos - float64(i)
	return x[i]*(1-f) + x[i+1]*f
}

// shot plays x from `from` at a speed that may change over time, shaped by an
// exponential decay.
func shot(x []float64, from int, seconds, decay float64, speed func(t float64) float64) material.PCM {
	n := int(seconds * material.Rate)
	out := silence(n)
	pos := float64(from)
	for i := range n {
		t := float64(i) / material.Rate
		g := math.Exp(-t/decay) * math.Min(1, float64(i)/40) * math.Min(1, float64(n-i)/200)
		p := pos
		if len(x) > from+1 {
			p = float64(from) + math.Mod(pos-float64(from), float64(len(x)-from-1))
		}
		v := read(x, p) * g
		out[0][i], out[1][i] = v, v
		pos += speed(t)
	}
	return out
}
