package sheetsplit

import (
	"context"
	"image"
	"math"
	"sort"

	cs "toolbox/core/contactsheet"
)

// Find on page (SPEC §4.2): pure Go, no models. The steps are commented where
// they happen.

const workLong = 2000 // the work copy's long side

// foundBox is one picture found on a page, in pixels of the (deskewed) page
// image; capBox is the band under it that holds its caption (W == 0: none).
type foundBox struct {
	box, capBox cs.Rect
}

type findResult struct {
	// img is the page the boxes refer to: the input, or the input rotated by
	// angle degrees to straighten a scan.
	img   *image.RGBA
	angle float64
	// mapPt maps a point of the input page to the same point of img.
	mapPt func(x, y float64) (float64, float64)
	boxes []foundBox
	bg    [3]uint8
	thr   int
}

type findParams struct {
	Sensitivity float64
	Trim        int
}

func fgThreshold(sens float64) int {
	return max(1, int(math.Round(18*(1.5-sens))))
}

// findBoxes finds the pictures on one page image.
func findBoxes(ctx context.Context, src image.Image, p findParams) (findResult, error) {
	full := toRGBA(src)
	thr := fgThreshold(p.Sensitivity)
	wk, scale := downscale(full, workLong)
	bg := ringMedian(wk)
	res := findResult{img: full, bg: bg, thr: thr, mapPt: func(x, y float64) (float64, float64) { return x, y }}

	// 3. Deskew: the rotation that makes the row/column profiles most peaked.
	raw := foreground(wk, bg, thr)
	if a := deskewAngle(raw, wk.Rect.Dx(), wk.Rect.Dy()); a != 0 {
		if err := ctx.Err(); err != nil {
			return res, err
		}
		res.img = rotateRGBA(full, a, bg)
		res.angle = a
		cx, cy := float64(full.Rect.Dx())/2, float64(full.Rect.Dy())/2
		sn, cn := math.Sincos(a * math.Pi / 180)
		res.mapPt = func(x, y float64) (float64, float64) {
			dx, dy := x-cx, y-cy
			return cn*dx - sn*dy + cx, sn*dx + cn*dy + cy
		}
		wk, scale = downscale(res.img, workLong)
		raw = foreground(wk, bg, thr)
	}
	if err := ctx.Err(); err != nil {
		return res, err
	}
	w, h := wk.Rect.Dx(), wk.Rect.Dy()

	// 2. Foreground mask, closed (5 px) then opened (3 px).
	clean := boxMorph(boxMorph(raw, w, h, 5, false), w, h, 5, true)  // close = dilate, erode
	clean = boxMorph(boxMorph(clean, w, h, 3, true), w, h, 3, false) // open = erode, dilate

	// 4–5. Bands, blocks, the photo inside each block.
	photos := findPhotos(clean, w, h)
	if err := ctx.Err(); err != nil {
		return res, err
	}
	// 6. Lattice.
	photos = snapLattice(photos, clean, w, h)

	// Caption bands from the raw mask (thin text would not survive the open).
	boxes := make([]foundBox, len(photos))
	for i, b := range photos {
		boxes[i] = foundBox{box: b, capBox: captionBand(raw, w, h, photos, i)}
	}

	// 7. Refine at full resolution, then trim.
	fw, fh := res.img.Rect.Dx(), res.img.Rect.Dy()
	for i := range boxes {
		b := scaleRect(boxes[i].box, scale)
		b = refineBox(res.img, bg, thr, b)
		b = trimRect(b, float64(p.Trim), fw, fh)
		boxes[i].box = b
		if c := boxes[i].capBox; c.W > 0 {
			boxes[i].capBox = clipRect(scaleRect(c, scale), fw, fh)
		}
	}
	res.boxes = boxes
	return res, nil
}

func scaleRect(r cs.Rect, s float64) cs.Rect {
	return cs.Rect{X: r.X * s, Y: r.Y * s, W: r.W * s, H: r.H * s}
}

func clipRect(r cs.Rect, w, h int) cs.Rect {
	x0, y0 := math.Max(r.X, 0), math.Max(r.Y, 0)
	x1, y1 := math.Min(r.X+r.W, float64(w)), math.Min(r.Y+r.H, float64(h))
	if x1 <= x0 || y1 <= y0 {
		return cs.Rect{}
	}
	return cs.Rect{X: x0, Y: y0, W: x1 - x0, H: y1 - y0}
}

func trimRect(r cs.Rect, t float64, w, h int) cs.Rect {
	if t > 0 {
		t = math.Min(t, math.Min(r.W, r.H)/2-1)
		if t > 0 {
			r = cs.Rect{X: r.X + t, Y: r.Y + t, W: r.W - 2*t, H: r.H - 2*t}
		}
	}
	return clipRect(r, w, h)
}

// downscale box-filters img so its long side is at most long. It returns
// img itself when it is small enough, and the factor full/work.
func downscale(img *image.RGBA, long int) (*image.RGBA, float64) {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	if max(w, h) <= long {
		return img, 1
	}
	f := float64(max(w, h)) / float64(long)
	nw, nh := max(1, int(float64(w)/f)), max(1, int(float64(h)/f))
	out := image.NewRGBA(image.Rect(0, 0, nw, nh))
	fx, fy := float64(w)/float64(nw), float64(h)/float64(nh)
	for y := 0; y < nh; y++ {
		y0 := int(float64(y) * fy)
		y1 := max(y0+1, min(h, int(float64(y+1)*fy)))
		for x := 0; x < nw; x++ {
			x0 := int(float64(x) * fx)
			x1 := max(x0+1, min(w, int(float64(x+1)*fx)))
			var r, g, b, n uint32
			for yy := y0; yy < y1; yy++ {
				row := img.Pix[yy*img.Stride:]
				for xx := x0; xx < x1; xx++ {
					o := xx * 4
					r += uint32(row[o])
					g += uint32(row[o+1])
					b += uint32(row[o+2])
					n++
				}
			}
			o := y*out.Stride + x*4
			out.Pix[o], out.Pix[o+1], out.Pix[o+2], out.Pix[o+3] = uint8(r/n), uint8(g/n), uint8(b/n), 255
		}
	}
	return out, f
}

// 2. Background: the median colour of a 2 % border ring.
func ringMedian(img *image.RGBA) [3]uint8 {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	t := max(2, int(0.02*float64(min(w, h))))
	t = min(t, min(w, h)/2)
	var hist [3][256]int
	n := 0
	add := func(x, y int) {
		o := y*img.Stride + x*4
		hist[0][img.Pix[o]]++
		hist[1][img.Pix[o+1]]++
		hist[2][img.Pix[o+2]]++
		n++
	}
	for y := 0; y < h; y++ {
		if y < t || y >= h-t {
			for x := 0; x < w; x++ {
				add(x, y)
			}
			continue
		}
		for x := 0; x < t; x++ {
			add(x, y)
		}
		for x := w - t; x < w; x++ {
			add(x, y)
		}
	}
	var out [3]uint8
	for c := 0; c < 3; c++ {
		acc := 0
		for v := 0; v < 256; v++ {
			acc += hist[c][v]
			if acc*2 >= n {
				out[c] = uint8(v)
				break
			}
		}
	}
	return out
}

func chanDist(pix []uint8, o int, bg [3]uint8) int {
	d := 0
	for c := 0; c < 3; c++ {
		v := int(pix[o+c]) - int(bg[c])
		if v < 0 {
			v = -v
		}
		if v > d {
			d = v
		}
	}
	return d
}

// foreground marks pixels whose largest channel distance to bg exceeds thr.
func foreground(img *image.RGBA, bg [3]uint8, thr int) []bool {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	m := make([]bool, w*h)
	for y := 0; y < h; y++ {
		row := img.Pix[y*img.Stride:]
		for x := 0; x < w; x++ {
			m[y*w+x] = chanDist(row, x*4, bg) > thr
		}
	}
	return m
}

// boxMorph is a square erosion (erode true) or dilation with a k × k
// window, done as two 1-D passes over prefix sums. Outside the image counts
// as foreground for erosion (edges don't erode) and background for dilation.
func boxMorph(m []bool, w, h, k int, erode bool) []bool {
	r := k / 2
	tmp := make([]bool, len(m))
	pre := make([]int32, max(w, h)+1)
	pass := func(src, dst []bool, n, lines int, at func(line, i int) int) {
		for l := 0; l < lines; l++ {
			pre[0] = 0
			for i := 0; i < n; i++ {
				v := int32(0)
				if src[at(l, i)] {
					v = 1
				}
				pre[i+1] = pre[i] + v
			}
			for i := 0; i < n; i++ {
				a, b := max(0, i-r), min(n, i+r+1)
				c := int(pre[b] - pre[a])
				if erode {
					dst[at(l, i)] = c == b-a
				} else {
					dst[at(l, i)] = c > 0
				}
			}
		}
	}
	pass(m, tmp, w, h, func(l, i int) int { return l*w + i })
	out := make([]bool, len(m))
	pass(tmp, out, h, w, func(l, i int) int { return i*w + l })
	return out
}

// 3. deskewAngle returns the rotation (degrees, to apply to the page) in
// −3..+3 that makes the row and column profiles of the mask most peaked; 0
// when it is within 0.3° or isn't clearly better than 0.
func deskewAngle(mask []bool, w, h int) float64 {
	var pts []int32
	n := 0
	for _, v := range mask {
		if v {
			n++
		}
	}
	if n < 100 {
		return 0
	}
	step := n/250000 + 1
	k := 0
	for i, v := range mask {
		if v {
			if k%step == 0 {
				pts = append(pts, int32(i))
			}
			k++
		}
	}
	const (
		lim  = 3.0
		stp  = 0.25
		nAng = int(2*lim/stp) + 1
	)
	size := 2*(w+h) + 8
	off := float64(w + h)
	rows := make([]int32, size)
	cols := make([]int32, size)
	cx, cy := float64(w)/2, float64(h)/2
	var score [nAng]float64
	for ai := 0; ai < nAng; ai++ {
		a := -lim + float64(ai)*stp
		sn, cn := math.Sincos(a * math.Pi / 180)
		clear(rows)
		clear(cols)
		for _, p := range pts {
			x, y := float64(int(p)%w)-cx, float64(int(p)/w)-cy
			yy := sn*x + cn*y
			xx := cn*x - sn*y
			rows[int(yy+off)]++
			cols[int(xx+off)]++
		}
		s := 0.0
		for i := range rows {
			s += float64(rows[i])*float64(rows[i]) + float64(cols[i])*float64(cols[i])
		}
		score[ai] = s
	}
	best := 0
	for i := range score {
		if score[i] > score[best] {
			best = i
		}
	}
	zero := nAng / 2
	if best == zero || score[best] < score[zero]*1.02 {
		return 0
	}
	a := -lim + float64(best)*stp
	if best > 0 && best < nAng-1 {
		s0, s1, s2 := score[best-1], score[best], score[best+1]
		if den := s0 - 2*s1 + s2; den < 0 {
			a += math.Max(-stp/2, math.Min(stp/2, 0.5*(s0-s2)/den*stp))
		}
	}
	if math.Abs(a) <= 0.3 {
		return 0
	}
	return a
}

// rotateRGBA rotates src by deg about its centre (same size, bilinear),
// filling uncovered pixels with bg. A point p goes to R(deg)·(p − c) + c in
// y-down coordinates.
func rotateRGBA(src *image.RGBA, deg float64, bg [3]uint8) *image.RGBA {
	w, h := src.Rect.Dx(), src.Rect.Dy()
	out := image.NewRGBA(src.Rect)
	sn, cn := math.Sincos(deg * math.Pi / 180)
	cx, cy := float64(w)/2, float64(h)/2
	for y := 0; y < h; y++ {
		dy := float64(y) + 0.5 - cy
		orow := out.Pix[y*out.Stride:]
		for x := 0; x < w; x++ {
			dx := float64(x) + 0.5 - cx
			sx := cn*dx + sn*dy + cx - 0.5
			sy := -sn*dx + cn*dy + cy - 0.5
			o := x * 4
			if sx < 0 || sy < 0 || sx > float64(w-1) || sy > float64(h-1) {
				orow[o], orow[o+1], orow[o+2], orow[o+3] = bg[0], bg[1], bg[2], 255
				continue
			}
			x0, y0 := int(sx), int(sy)
			fx, fy := sx-float64(x0), sy-float64(y0)
			x1, y1 := min(x0+1, w-1), min(y0+1, h-1)
			p00, p10 := src.Pix[y0*src.Stride+x0*4:], src.Pix[y0*src.Stride+x1*4:]
			p01, p11 := src.Pix[y1*src.Stride+x0*4:], src.Pix[y1*src.Stride+x1*4:]
			for c := 0; c < 3; c++ {
				v := (float64(p00[c])*(1-fx)+float64(p10[c])*fx)*(1-fy) + (float64(p01[c])*(1-fx)+float64(p11[c])*fx)*fy
				orow[o+c] = uint8(v + 0.5)
			}
			orow[o+3] = 255
		}
	}
	return out
}

// 4. runs returns the [start, end) runs where on[i] holds; runs closer than
// gap merge and runs shorter than minLen vanish.
func runs(on []bool, gap, minLen int) [][2]int {
	var out [][2]int
	start := -1
	for i := 0; i <= len(on); i++ {
		if i < len(on) && on[i] {
			if start < 0 {
				start = i
			}
			continue
		}
		if start >= 0 {
			if n := len(out); n > 0 && start-out[n-1][1] < gap {
				out[n-1][1] = i
			} else {
				out = append(out, [2]int{start, i})
			}
			start = -1
		}
	}
	keep := out[:0]
	for _, r := range out {
		if r[1]-r[0] >= minLen {
			keep = append(keep, r)
		}
	}
	return keep
}

type irect struct{ x0, y0, x1, y1 int } // [x0,x1) × [y0,y1)

func (r irect) w() int { return r.x1 - r.x0 }
func (r irect) h() int { return r.y1 - r.y0 }

func irectToRect(r irect) cs.Rect {
	return cs.Rect{X: float64(r.x0), Y: float64(r.y0), W: float64(r.w()), H: float64(r.h())}
}

func countIn(m []bool, w int, r irect) int {
	n := 0
	for y := r.y0; y < r.y1; y++ {
		for x := r.x0; x < r.x1; x++ {
			if m[y*w+x] {
				n++
			}
		}
	}
	return n
}

// findPhotos does steps 4 and 5: projection bands, their crossings as
// candidate blocks, and the photo (the largest axis-aligned component that
// fills ≥ 85 % of its bounding box) inside each block.
func findPhotos(m []bool, w, h int) []cs.Rect {
	rowFrac := make([]float64, h)
	colFrac := make([]float64, w)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			if m[y*w+x] {
				rowFrac[y]++
				colFrac[x]++
			}
		}
	}
	rowOn := make([]bool, h)
	colOn := make([]bool, w)
	for y := range rowOn {
		rowOn[y] = rowFrac[y]/float64(w) > 0.02
	}
	for x := range colOn {
		colOn[x] = colFrac[x]/float64(h) > 0.02
	}
	rb := runs(rowOn, max(1, int(0.006*float64(h))), max(2, int(0.004*float64(h))))
	cb := runs(colOn, max(1, int(0.006*float64(w))), max(2, int(0.004*float64(w))))
	minSide := math.Max(8, 0.03*float64(max(w, h)))
	var photos []cs.Rect
	for _, r := range rb {
		for _, c := range cb {
			blk := irect{c[0], r[0], c[1], r[1]}
			if float64(countIn(m, w, blk)) < 0.15*float64(blk.w()*blk.h()) {
				continue
			}
			for _, p := range photosIn(m, w, blk) {
				ps := math.Min(p.W, p.H)
				if ps < minSide || math.Max(p.W, p.H)/ps > 6 {
					continue
				}
				photos = append(photos, p)
			}
		}
	}
	photos = dropOverlaps(photos)
	if len(photos) >= 4 {
		areas := make([]float64, len(photos))
		for i, p := range photos {
			areas[i] = rectArea(p)
		}
		sort.Float64s(areas)
		med := areas[len(areas)/2]
		keep := photos[:0]
		for _, p := range photos {
			if rectArea(p) >= 0.3*med {
				keep = append(keep, p)
			}
		}
		photos = keep
	}
	sort.SliceStable(photos, func(a, b int) bool {
		if photos[a].Y != photos[b].Y {
			return photos[a].Y < photos[b].Y
		}
		return photos[a].X < photos[b].X
	})
	return photos
}

// photosIn returns the photo of one block: its largest component with fill ≥
// 85 % of its bounding box, else the largest component's box. A block that
// holds two such components (a merged pair) returns both.
func photosIn(m []bool, w int, blk irect) []cs.Rect {
	bw, bh := blk.w(), blk.h()
	seen := make([]bool, bw*bh)
	type comp struct {
		box  irect
		area int
	}
	var comps []comp
	stack := make([]int, 0, 1024)
	for sy := 0; sy < bh; sy++ {
		for sx := 0; sx < bw; sx++ {
			i := sy*bw + sx
			if seen[i] || !m[(blk.y0+sy)*w+blk.x0+sx] {
				continue
			}
			c := comp{box: irect{sx, sy, sx + 1, sy + 1}}
			stack = append(stack[:0], i)
			seen[i] = true
			for len(stack) > 0 {
				p := stack[len(stack)-1]
				stack = stack[:len(stack)-1]
				x, y := p%bw, p/bw
				c.area++
				c.box.x0, c.box.y0 = min(c.box.x0, x), min(c.box.y0, y)
				c.box.x1, c.box.y1 = max(c.box.x1, x+1), max(c.box.y1, y+1)
				for _, d := range [4][2]int{{1, 0}, {-1, 0}, {0, 1}, {0, -1}} {
					nx, ny := x+d[0], y+d[1]
					if nx < 0 || ny < 0 || nx >= bw || ny >= bh {
						continue
					}
					ni := ny*bw + nx
					if !seen[ni] && m[(blk.y0+ny)*w+blk.x0+nx] {
						seen[ni] = true
						stack = append(stack, ni)
					}
				}
			}
			comps = append(comps, c)
		}
	}
	if len(comps) == 0 {
		return nil
	}
	sort.SliceStable(comps, func(a, b int) bool { return comps[a].area > comps[b].area })
	toRect := func(bb irect) cs.Rect {
		return irectToRect(irect{blk.x0 + bb.x0, blk.y0 + bb.y0, blk.x0 + bb.x1, blk.y0 + bb.y1})
	}
	var out []cs.Rect
	best := 0
	for _, c := range comps {
		fill := float64(c.area) / float64(c.box.w()*c.box.h())
		if fill < 0.85 {
			continue
		}
		if best == 0 {
			best = c.area
		}
		if c.area*10 >= best*6 {
			out = append(out, toRect(c.box))
		}
	}
	if len(out) == 0 {
		out = append(out, toRect(comps[0].box))
	}
	return out
}

// dropOverlaps removes boxes that mostly lie inside a larger one.
func dropOverlaps(in []cs.Rect) []cs.Rect {
	var out []cs.Rect
	for i, a := range in {
		drop := false
		for j, b := range in {
			if i == j {
				continue
			}
			small := rectArea(a)
			if rectArea(b) < small || (rectArea(b) == small && j > i) {
				continue
			}
			if rectInter(a, b) >= 0.5*small {
				drop = true
				break
			}
		}
		if !drop {
			out = append(out, a)
		}
	}
	return out
}

func median(v []float64) float64 {
	s := append([]float64(nil), v...)
	sort.Float64s(s)
	return s[len(s)/2]
}

// 6. snapLattice snaps boxes to a lattice when at least 80 % of the R × C
// lattice cells hold a box: lefts/tops to their cluster's median, sizes to the
// column/row median when they differ by under 4 %. A missing lattice cell is
// filled when its area is at least half foreground.
func snapLattice(in []cs.Rect, m []bool, w, h int) []cs.Rect {
	n := len(in)
	if n < 3 {
		return in
	}
	lefts, tops := make([]float64, n), make([]float64, n)
	for i, b := range in {
		lefts[i], tops[i] = b.X, b.Y
	}
	colID := cluster(lefts, 0.015*float64(w))
	rowID := cluster(tops, 0.015*float64(h))
	C, R := 0, 0
	for i := range in {
		C, R = max(C, colID[i]), max(R, rowID[i])
	}
	if float64(n) < 0.8*float64(R*C) {
		return in
	}
	colLeft, colW := make([]float64, C+1), make([]float64, C+1)
	rowTop, rowH := make([]float64, R+1), make([]float64, R+1)
	collect := func(ids []int, count int, pos func(cs.Rect) float64, size func(cs.Rect) float64, outPos, outSize []float64) {
		for k := 1; k <= count; k++ {
			var ps, ss []float64
			for i, b := range in {
				if ids[i] == k {
					ps = append(ps, pos(b))
					ss = append(ss, size(b))
				}
			}
			outPos[k] = median(ps)
			md := median(ss)
			outSize[k] = md
			for _, s := range ss {
				if math.Abs(s-md) > 0.04*md {
					outSize[k] = 0 // sizes vary: keep each box's own
					break
				}
			}
		}
	}
	collect(colID, C, func(b cs.Rect) float64 { return b.X }, func(b cs.Rect) float64 { return b.W }, colLeft, colW)
	collect(rowID, R, func(b cs.Rect) float64 { return b.Y }, func(b cs.Rect) float64 { return b.H }, rowTop, rowH)
	out := make([]cs.Rect, 0, n)
	occupied := map[[2]int]bool{}
	for i, b := range in {
		c, r := colID[i], rowID[i]
		nb := cs.Rect{X: colLeft[c], Y: rowTop[r], W: b.W, H: b.H}
		if colW[c] > 0 {
			nb.W = colW[c]
		}
		if rowH[r] > 0 {
			nb.H = rowH[r]
		}
		out = append(out, nb)
		occupied[[2]int{r, c}] = true
	}
	for r := 1; r <= R; r++ {
		for c := 1; c <= C; c++ {
			if occupied[[2]int{r, c}] || colW[c] == 0 || rowH[r] == 0 {
				continue
			}
			nb := cs.Rect{X: colLeft[c], Y: rowTop[r], W: colW[c], H: rowH[r]}
			ir := irect{int(nb.X), int(nb.Y), int(nb.X + nb.W), int(nb.Y + nb.H)}
			if ir.x0 < 0 || ir.y0 < 0 || ir.x1 > w || ir.y1 > h || ir.w() < 1 || ir.h() < 1 {
				continue
			}
			if float64(countIn(m, w, ir)) < 0.5*float64(ir.w()*ir.h()) {
				continue
			}
			clash := false
			for _, o := range out {
				if rectInter(nb, o) > 0.1*rectArea(nb) {
					clash = true
					break
				}
			}
			if !clash {
				out = append(out, nb)
			}
		}
	}
	sort.SliceStable(out, func(a, b int) bool {
		if out[a].Y != out[b].Y {
			return out[a].Y < out[b].Y
		}
		return out[a].X < out[b].X
	})
	return out
}

// captionBand finds the foreground left under photo i (within 25 % of its
// height, not running into another picture) in the raw mask and returns its
// bounding box, padded a little; W == 0 when there is none.
func captionBand(raw []bool, w, h int, photos []cs.Rect, i int) cs.Rect {
	b := photos[i]
	x0, x1 := b.X-0.15*b.W, b.X+b.W*1.15
	y0, y1 := b.Y+b.H+1, b.Y+b.H+0.25*b.H
	for j, o := range photos {
		if j == i || o.Y+o.H <= y0 || o.Y >= y1 {
			continue
		}
		if o.X < b.X+b.W && o.X+o.W > b.X { // another picture under this one
			y1 = math.Min(y1, o.Y-1)
		} else if o.X >= b.X+b.W {
			x1 = math.Min(x1, o.X-1)
		} else {
			x0 = math.Max(x0, o.X+o.W+1)
		}
	}
	r := irect{max(0, int(x0)), max(0, int(y0)), min(w, int(x1)), min(h, int(y1))}
	if r.w() < 4 || r.h() < 3 {
		return cs.Rect{}
	}
	bb := irect{r.x1, r.y1, r.x0, r.y0}
	count := 0
	for y := r.y0; y < r.y1; y++ {
		for x := r.x0; x < r.x1; x++ {
			if raw[y*w+x] {
				count++
				bb.x0, bb.y0 = min(bb.x0, x), min(bb.y0, y)
				bb.x1, bb.y1 = max(bb.x1, x+1), max(bb.y1, y+1)
			}
		}
	}
	if count < 12 || bb.h() < 3 {
		return cs.Rect{}
	}
	pad := 3
	pr := irect{max(r.x0, bb.x0-pad), max(r.y0, bb.y0-pad), min(r.x1, bb.x1+pad), min(r.y1, bb.y1+pad)}
	return irectToRect(pr)
}

// 7. refineBox moves each edge of b (full-res pixels) to the first line, from
// the outside in, where at least 90 % of the pixels differ from the
// background; at most 3 % of the box's side (so photos with pale edges are not
// eaten away).
func refineBox(img *image.RGBA, bg [3]uint8, thr int, b cs.Rect) cs.Rect {
	W, H := img.Rect.Dx(), img.Rect.Dy()
	l, r := int(math.Round(b.X)), int(math.Round(b.X+b.W))
	t, bo := int(math.Round(b.Y)), int(math.Round(b.Y+b.H))
	l, t = clampInt(l, 0, W-1), clampInt(t, 0, H-1)
	r, bo = clampInt(r, l+1, W), clampInt(bo, t+1, H)
	colFrac := func(x, y0, y1 int) float64 {
		if x < 0 || x >= W || y1 <= y0 {
			return 0
		}
		n := 0
		for y := y0; y < y1; y++ {
			if chanDist(img.Pix, y*img.Stride+x*4, bg) > thr {
				n++
			}
		}
		return float64(n) / float64(y1-y0)
	}
	rowFrac := func(y, x0, x1 int) float64 {
		if y < 0 || y >= H || x1 <= x0 {
			return 0
		}
		n := 0
		row := img.Pix[y*img.Stride:]
		for x := x0; x < x1; x++ {
			if chanDist(row, x*4, bg) > thr {
				n++
			}
		}
		return float64(n) / float64(x1-x0)
	}
	spanY0, spanY1 := t+(bo-t)/20, bo-(bo-t)/20
	dx := max(2, int(0.03*float64(r-l)))
	for x := l - dx; x <= l+dx; x++ {
		if colFrac(x, spanY0, spanY1) >= 0.9 {
			l = x
			break
		}
	}
	for x := r - 1 + dx; x >= r-1-dx; x-- {
		if colFrac(x, spanY0, spanY1) >= 0.9 {
			r = x + 1
			break
		}
	}
	if r <= l {
		return b
	}
	spanX0, spanX1 := l+(r-l)/20, r-(r-l)/20
	dy := max(2, int(0.03*float64(bo-t)))
	for y := t - dy; y <= t+dy; y++ {
		if rowFrac(y, spanX0, spanX1) >= 0.9 {
			t = y
			break
		}
	}
	for y := bo - 1 + dy; y >= bo-1-dy; y-- {
		if rowFrac(y, spanX0, spanX1) >= 0.9 {
			bo = y + 1
			break
		}
	}
	if bo <= t {
		return b
	}
	return cs.Rect{X: float64(l), Y: float64(t), W: float64(r - l), H: float64(bo - t)}
}
