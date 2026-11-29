package unwatermark

import (
	"image"
	"image/color"
	"math"
	"sort"
)

// Small float image helpers (blur, Sobel, NCC, resampling). Pure Go; kept in
// the module so core/** is untouched.

// plane is a single-channel float image.
type plane struct {
	w, h int
	v    []float32
}

func newPlane(w, h int) *plane { return &plane{w: w, h: h, v: make([]float32, w*h)} }

func (p *plane) at(x, y int) float32 {
	x = min(max(x, 0), p.w-1)
	y = min(max(y, 0), p.h-1)
	return p.v[y*p.w+x]
}

// rgb is an interleaved 3-channel float image, sRGB 0..1.
type rgb struct {
	w, h int
	v    []float32
}

func newRGB(w, h int) *rgb { return &rgb{w: w, h: h, v: make([]float32, w*h*3)} }

// channel extracts channel c.
func (r *rgb) channel(c int) *plane {
	p := newPlane(r.w, r.h)
	for i := range p.v {
		p.v[i] = r.v[i*3+c]
	}
	return p
}

func (r *rgb) luma() *plane {
	p := newPlane(r.w, r.h)
	for i := range p.v {
		p.v[i] = 0.299*r.v[i*3] + 0.587*r.v[i*3+1] + 0.114*r.v[i*3+2]
	}
	return p
}

// rowReader writes row y of an image as float RGB into dst (len w*3).
type rowReader func(y int, dst []float32)

func imageRows(img image.Image, r image.Rectangle) rowReader {
	switch s := img.(type) {
	case *image.NRGBA:
		return func(y int, dst []float32) {
			o := s.PixOffset(r.Min.X, r.Min.Y+y)
			for x := 0; x < r.Dx(); x++ {
				dst[x*3] = float32(s.Pix[o]) / 255
				dst[x*3+1] = float32(s.Pix[o+1]) / 255
				dst[x*3+2] = float32(s.Pix[o+2]) / 255
				o += 4
			}
		}
	case *image.YCbCr:
		return func(y int, dst []float32) {
			for x := 0; x < r.Dx(); x++ {
				px, py := r.Min.X+x, r.Min.Y+y
				yy := float32(s.Y[s.YOffset(px, py)])
				ci := s.COffset(px, py)
				cb := float32(s.Cb[ci]) - 128
				cr := float32(s.Cr[ci]) - 128
				dst[x*3] = clamp01((yy + 1.402*cr) / 255)
				dst[x*3+1] = clamp01((yy - 0.344136*cb - 0.714136*cr) / 255)
				dst[x*3+2] = clamp01((yy + 1.772*cb) / 255)
			}
		}
	}
	return func(y int, dst []float32) {
		for x := 0; x < r.Dx(); x++ {
			c := color.NRGBAModel.Convert(img.At(r.Min.X+x, r.Min.Y+y)).(color.NRGBA)
			dst[x*3] = float32(c.R) / 255
			dst[x*3+1] = float32(c.G) / 255
			dst[x*3+2] = float32(c.B) / 255
		}
	}
}

func clamp01(v float32) float32 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

// regionRGB converts a region of img to float RGB. Pixels requested beyond
// the image replicate the edge.
func regionRGB(img image.Image, r image.Rectangle) *rgb {
	b := img.Bounds()
	out := newRGB(r.Dx(), r.Dy())
	in := r.Intersect(b)
	if in.Empty() {
		return out
	}
	rows := imageRows(img, in)
	line := make([]float32, in.Dx()*3)
	for y := 0; y < r.Dy(); y++ {
		sy := min(max(r.Min.Y+y, in.Min.Y), in.Max.Y-1) - in.Min.Y
		rows(sy, line)
		for x := 0; x < r.Dx(); x++ {
			sx := min(max(r.Min.X+x, in.Min.X), in.Max.X-1) - in.Min.X
			copy(out.v[(y*r.Dx()+x)*3:], line[sx*3:sx*3+3])
		}
	}
	return out
}

// axis holds the resampling weights of one axis.
type axis struct {
	start []int
	w     [][]float32
}

func axisWeights(sn, dn int) axis {
	a := axis{start: make([]int, dn), w: make([][]float32, dn)}
	if dn < sn {
		scale := float64(sn) / float64(dn)
		for i := 0; i < dn; i++ {
			lo, hi := float64(i)*scale, float64(i+1)*scale
			s0, s1 := int(math.Floor(lo)), min(int(math.Ceil(hi)), sn)
			ws := make([]float32, 0, max(s1-s0, 1))
			var sum float32
			for s := s0; s < s1; s++ {
				ov := math.Max(math.Min(hi, float64(s+1))-math.Max(lo, float64(s)), 0)
				ws = append(ws, float32(ov))
				sum += float32(ov)
			}
			if sum <= 0 {
				s0 = min(s0, sn-1)
				ws, sum = []float32{1}, 1
			}
			for k := range ws {
				ws[k] /= sum
			}
			a.start[i], a.w[i] = s0, ws
		}
		return a
	}
	for i := 0; i < dn; i++ {
		c := (float64(i)+0.5)*float64(sn)/float64(dn) - 0.5
		i0 := int(math.Floor(c))
		f := float32(c - float64(i0))
		s0 := min(max(i0, 0), sn-1)
		s1 := min(max(i0+1, 0), sn-1)
		if s0 == s1 {
			a.start[i], a.w[i] = s0, []float32{1}
		} else {
			a.start[i], a.w[i] = s0, []float32{1 - f, f}
		}
	}
	return a
}

// resample resizes a ch-channel float image to nw×nh (area average when
// shrinking, bilinear when growing), reading source rows through get.
func resample(sw, sh, ch int, get func(y int, dst []float32), nw, nh int) []float32 {
	ax, ay := axisWeights(sw, nw), axisWeights(sh, nh)
	tmp := make([]float32, nw*sh*ch)
	line := make([]float32, sw*ch)
	for y := 0; y < sh; y++ {
		get(y, line)
		for x := 0; x < nw; x++ {
			for c := 0; c < ch; c++ {
				var s float32
				for k, w := range ax.w[x] {
					s += w * line[(ax.start[x]+k)*ch+c]
				}
				tmp[(y*nw+x)*ch+c] = s
			}
		}
	}
	out := make([]float32, nw*nh*ch)
	for y := 0; y < nh; y++ {
		o := out[y*nw*ch : (y+1)*nw*ch]
		for k, w := range ay.w[y] {
			row := tmp[(ay.start[y]+k)*nw*ch : (ay.start[y]+k+1)*nw*ch]
			for i, v := range row {
				o[i] += w * v
			}
		}
	}
	return out
}

// resizeImage resizes the whole image to nw×nh as float RGB.
func resizeImage(img image.Image, nw, nh int) *rgb {
	b := img.Bounds()
	return &rgb{w: nw, h: nh, v: resample(b.Dx(), b.Dy(), 3, imageRows(img, b), nw, nh)}
}

func resizePlane(p *plane, nw, nh int) *plane {
	if p.w == nw && p.h == nh {
		return p
	}
	return &plane{w: nw, h: nh, v: resample(p.w, p.h, 1, func(y int, dst []float32) { copy(dst, p.v[y*p.w:(y+1)*p.w]) }, nw, nh)}
}

func resizeRGB(r *rgb, nw, nh int) *rgb {
	if r.w == nw && r.h == nh {
		return r
	}
	return &rgb{w: nw, h: nh, v: resample(r.w, r.h, 3, func(y int, dst []float32) { copy(dst, r.v[y*r.w*3:(y+1)*r.w*3]) }, nw, nh)}
}

// blur is a separable Gaussian with clamped edges.
func blur(p *plane, sigma float64) *plane {
	if sigma < 0.3 {
		return p
	}
	r := int(math.Ceil(sigma * 3))
	k := make([]float32, 2*r+1)
	var sum float32
	for i := range k {
		d := float64(i - r)
		k[i] = float32(math.Exp(-d * d / (2 * sigma * sigma)))
		sum += k[i]
	}
	for i := range k {
		k[i] /= sum
	}
	tmp := newPlane(p.w, p.h)
	for y := 0; y < p.h; y++ {
		row := p.v[y*p.w : (y+1)*p.w]
		for x := 0; x < p.w; x++ {
			var s float32
			for i := -r; i <= r; i++ {
				s += k[i+r] * row[min(max(x+i, 0), p.w-1)]
			}
			tmp.v[y*p.w+x] = s
		}
	}
	out := newPlane(p.w, p.h)
	for y := 0; y < p.h; y++ {
		o := out.v[y*p.w : (y+1)*p.w]
		for i := -r; i <= r; i++ {
			row := tmp.v[min(max(y+i, 0), p.h-1)*p.w:]
			w := k[i+r]
			for x := range o {
				o[x] += w * row[x]
			}
		}
	}
	return out
}

// sobel returns the gradient magnitude (Sobel, edge clamped); 4 for a unit
// step.
func sobel(p *plane) *plane {
	out := newPlane(p.w, p.h)
	for y := 0; y < p.h; y++ {
		for x := 0; x < p.w; x++ {
			a, b, c := p.at(x-1, y-1), p.at(x, y-1), p.at(x+1, y-1)
			d, f := p.at(x-1, y), p.at(x+1, y)
			g, h, i := p.at(x-1, y+1), p.at(x, y+1), p.at(x+1, y+1)
			gx := (c + 2*f + i) - (a + 2*d + g)
			gy := (g + 2*h + i) - (a + 2*b + c)
			out.v[y*p.w+x] = float32(math.Sqrt(float64(gx*gx + gy*gy)))
		}
	}
	return out
}

// edgeMap is the gradient used for alignment: sqrt(sobel/4) of luma, so weak
// logo edges aren't drowned by strong content edges.
func edgeMap(luma *plane) *plane {
	g := sobel(luma)
	for i, v := range g.v {
		g.v[i] = float32(math.Sqrt(float64(v) / 4))
	}
	return g
}

// downsample averages f×f blocks.
func downsample(p *plane, f int) *plane {
	if f <= 1 {
		return p
	}
	w, h := max(1, p.w/f), max(1, p.h/f)
	out := newPlane(w, h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var s, n float32
			for dy := 0; dy < f; dy++ {
				for dx := 0; dx < f; dx++ {
					sx, sy := x*f+dx, y*f+dy
					if sx < p.w && sy < p.h {
						s += p.v[sy*p.w+sx]
						n++
					}
				}
			}
			out.v[y*w+x] = s / n
		}
	}
	return out
}

// tplStats are a template's precomputed NCC terms.
type tplStats struct {
	t    *plane
	n    float64
	sum  float64
	norm float64
}

func newTplStats(t *plane) tplStats {
	var s, s2 float64
	for _, v := range t.v {
		s += float64(v)
		s2 += float64(v) * float64(v)
	}
	n := float64(len(t.v))
	return tplStats{t: t, n: n, sum: s, norm: math.Sqrt(math.Max(s2-s*s/n, 0))}
}

// ncc is the zero-mean normalised cross-correlation of t placed with its
// top-left at (x, y) in g; -1 when the window leaves g or is flat.
func (ts tplStats) ncc(g *plane, x, y int) float64 {
	t := ts.t
	if x < 0 || y < 0 || x+t.w > g.w || y+t.h > g.h || ts.norm < 1e-9 {
		return -1
	}
	var sg, sg2, sgt float64
	for j := 0; j < t.h; j++ {
		grow := g.v[(y+j)*g.w+x : (y+j)*g.w+x+t.w]
		trow := t.v[j*t.w : (j+1)*t.w]
		for i, gv := range grow {
			a := float64(gv)
			sg += a
			sg2 += a * a
			sgt += a * float64(trow[i])
		}
	}
	vg := sg2 - sg*sg/ts.n
	if vg < 1e-9 {
		return -1
	}
	return (sgt - sg*ts.sum/ts.n) / (math.Sqrt(vg) * ts.norm)
}

// searchNCC finds where template t best matches g near top-left (cx, cy),
// within ±rx, ±ry pixels, coarse to fine. It returns the top-left and the
// peak (-1 when nothing fits).
func searchNCC(g, t *plane, cx, cy, rx, ry int) (int, int, float64) {
	levels := []int{1}
	for f := 1; max(t.w, t.h)/f > 96 && f < 64; {
		f *= 2
		levels = append(levels, f)
	}
	bx, by := cx, cy
	peak := -1.0
	for li := len(levels) - 1; li >= 0; li-- {
		f := levels[li]
		gl, tl := downsample(g, f), downsample(t, f)
		if tl.w < 2 || tl.h < 2 {
			continue
		}
		ts := newTplStats(tl)
		var px, py, qx, qy int
		if li == len(levels)-1 {
			px, py = (cx+f/2)/f, (cy+f/2)/f
			qx, qy = (rx+f-1)/f+1, (ry+f-1)/f+1
		} else {
			px, py = bx*2, by*2
			qx, qy = 2, 2
		}
		peak = -1
		best := [2]int{px, py}
		for dy := -qy; dy <= qy; dy++ {
			for dx := -qx; dx <= qx; dx++ {
				if v := ts.ncc(gl, px+dx, py+dy); v > peak {
					peak, best = v, [2]int{px + dx, py + dy}
				}
			}
		}
		bx, by = best[0], best[1]
	}
	return bx, by, peak
}

// median returns the median of v.
func median(v []float32) float32 {
	if len(v) == 0 {
		return 0
	}
	c := append([]float32(nil), v...)
	sort.Slice(c, func(i, j int) bool { return c[i] < c[j] })
	return c[len(c)/2]
}

// dilate grows a boolean mask by r pixels (square window).
func dilate(m []bool, w, h, r int) []bool {
	if r <= 0 {
		return append([]bool(nil), m...)
	}
	tmp := make([]bool, len(m))
	for y := 0; y < h; y++ {
		cnt := 0
		for x := -r; x < w; x++ {
			if x+r < w && m[y*w+x+r] {
				cnt++
			}
			if x-r-1 >= 0 && m[y*w+x-r-1] {
				cnt--
			}
			if x >= 0 {
				tmp[y*w+x] = cnt > 0
			}
		}
	}
	out := make([]bool, len(m))
	for x := 0; x < w; x++ {
		cnt := 0
		for y := -r; y < h; y++ {
			if y+r < h && tmp[(y+r)*w+x] {
				cnt++
			}
			if y-r-1 >= 0 && tmp[(y-r-1)*w+x] {
				cnt--
			}
			if y >= 0 {
				out[y*w+x] = cnt > 0
			}
		}
	}
	return out
}

func invert(m []bool) []bool {
	o := make([]bool, len(m))
	for i, v := range m {
		o[i] = !v
	}
	return o
}

// erode shrinks a mask by r pixels.
func erode(m []bool, w, h, r int) []bool { return invert(dilate(invert(m), w, h, r)) }
