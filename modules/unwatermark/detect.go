package unwatermark

import (
	"image"
	"sort"
)

// label numbers the 4-connected components of mask (0 = none) and returns
// each one's bounding box.
func label(mask []bool, w, h int) ([]int32, []image.Rectangle) {
	lab := make([]int32, w*h)
	var boxes []image.Rectangle
	var stack []int
	for s := range mask {
		if !mask[s] || lab[s] != 0 {
			continue
		}
		id := int32(len(boxes) + 1)
		lab[s] = id
		stack = append(stack[:0], s)
		r := image.Rect(s%w, s/w, s%w+1, s/w+1)
		for len(stack) > 0 {
			p := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			x, y := p%w, p/w
			r = r.Union(image.Rect(x, y, x+1, y+1))
			for _, d := range [4][2]int{{1, 0}, {-1, 0}, {0, 1}, {0, -1}} {
				nx, ny := x+d[0], y+d[1]
				if nx < 0 || ny < 0 || nx >= w || ny >= h {
					continue
				}
				q := ny*w + nx
				if mask[q] && lab[q] == 0 {
					lab[q] = id
					stack = append(stack, q)
				}
			}
		}
		boxes = append(boxes, r)
	}
	return lab, boxes
}

// detectBox finds the logo's box (analysis pixels) in the median edge map.
// Picture content averages out in the median; the logo's edges don't. The
// strongest 0.5 % (closed by 9 px) is the core; the component of a lower,
// hysteresis threshold that holds most of the core is the box, padded by
// 6 px. When the lower threshold floods the picture, the core is used.
func detectBox(ma *plane) (image.Rectangle, bool) {
	w, h := ma.w, ma.h
	sorted := append([]float32(nil), ma.v...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
	hi := sorted[min(len(sorted)-1, int(float64(len(sorted))*0.995))]
	bg := sorted[len(sorted)/2]
	lo := bg + 0.4*(hi-bg)
	build := func(thr float32) []bool {
		m := make([]bool, w*h)
		for i, v := range ma.v {
			m[i] = v >= thr && v > 0
		}
		return erode(dilate(m, w, h, 4), w, h, 4)
	}
	core := build(hi)
	grown := build(lo)
	lab, boxes := label(grown, w, h)
	if len(boxes) == 0 {
		return image.Rectangle{}, false
	}
	weight := make([]int, len(boxes)+1)
	for i, c := range core {
		if c && lab[i] != 0 {
			weight[lab[i]]++
		}
	}
	best := 0
	for id := 1; id <= len(boxes); id++ {
		if weight[id] > weight[best] {
			best = id
		}
	}
	if best == 0 {
		return image.Rectangle{}, false
	}
	box := boxes[best-1]
	_, cboxes := label(core, w, h)
	if len(cboxes) > 0 {
		coreBox := cboxes[0]
		for _, b := range cboxes[1:] {
			if b.Dx()*b.Dy() > coreBox.Dx()*coreBox.Dy() {
				coreBox = b
			}
		}
		if box.Dx()*box.Dy() > 6*coreBox.Dx()*coreBox.Dy() && box.Dx()*box.Dy() > w*h/4 {
			box = coreBox
		}
	}
	return box.Inset(-6).Intersect(image.Rect(0, 0, w, h)), true
}
