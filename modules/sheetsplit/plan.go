package sheetsplit

import (
	"math"
	"sort"
	"strconv"

	cs "toolbox/core/contactsheet"
	"toolbox/core/pdfium"
)

// cell is one picture on one page while a page is being planned. Boxes are in
// the page's units (points for PDF pictures, pixels otherwise).
type cell struct {
	id        int // stable within a page; layers refer to it
	Box       cs.Rect
	CapBox    cs.Rect // the caption band (find/grid), W == 0 when none
	Caption   string
	CapSource cs.CaptionSource
	Row, Col  int
	Pic       *pdfium.PageImage // PDF pictures mode
	Skipped   string
	Edited    bool // the user moved or added the box: crop the rendered page
	Mode      cs.SplitMode
}

type layer struct {
	Box  cs.Rect
	Hash string
	Over []int // cell ids
}

// pagePlanData is the engine's plan for one page.
type pagePlanData struct {
	page    int
	mode    cs.SplitMode
	unit    string
	w, h    float64
	cells   []cell
	layers  []layer
	warning string
	hasText bool
	// img is the picture the boxes refer to (find/grid: the deskewed page);
	// nil in PDF pictures mode.
	img     *pageImage
	hasBand bool // some cell has a caption band that wants OCR
	// renderScale is pixels per page unit when a cell is cropped from a
	// render of the page (PDF pictures: Render DPI / 72; else 1).
	renderScale float64
}

func rectArea(r cs.Rect) float64 { return math.Max(r.W, 0) * math.Max(r.H, 0) }

func rectInter(a, b cs.Rect) float64 {
	x0, y0 := math.Max(a.X, b.X), math.Max(a.Y, b.Y)
	x1, y1 := math.Min(a.X+a.W, b.X+b.W), math.Min(a.Y+a.H, b.Y+b.H)
	if x1 <= x0 || y1 <= y0 {
		return 0
	}
	return (x1 - x0) * (y1 - y0)
}

func fromBox(b pdfium.Box) cs.Rect { return cs.Rect{X: b.X, Y: b.Y, W: b.W, H: b.H} }

// cluster groups values: a new cluster starts when a value is more than tol
// above the first value of the current one. It returns the 1-based cluster of
// every input value.
func cluster(vals []float64, tol float64) []int {
	idx := make([]int, len(vals))
	for i := range idx {
		idx[i] = i
	}
	sort.SliceStable(idx, func(a, b int) bool { return vals[idx[a]] < vals[idx[b]] })
	out := make([]int, len(vals))
	cl, first := 0, 0.0
	for k, i := range idx {
		if k == 0 || vals[i]-first > tol {
			cl++
			first = vals[i]
		}
		out[i] = cl
	}
	return out
}

// orderCells assigns Row/Col (tops clustered at 2 % of the page height, lefts
// at 2 % of its width) and sorts the cells into reading order.
func orderCells(cells []cell, pw, ph float64) {
	if len(cells) == 0 {
		return
	}
	tops := make([]float64, len(cells))
	lefts := make([]float64, len(cells))
	for i, c := range cells {
		tops[i], lefts[i] = c.Box.Y, c.Box.X
	}
	rows := cluster(tops, 0.02*ph)
	cols := cluster(lefts, 0.02*pw)
	for i := range cells {
		cells[i].Row, cells[i].Col = rows[i], cols[i]
	}
	sort.SliceStable(cells, func(a, b int) bool {
		x, y := cells[a], cells[b]
		if x.Row != y.Row {
			return x.Row < y.Row
		}
		if x.Col != y.Col {
			return x.Col < y.Col
		}
		return x.Box.X < y.Box.X
	})
}

// nextID is one more than the largest id in cells.
func nextID(cells []cell) int {
	n := 0
	for _, c := range cells {
		n = max(n, c.id+1)
	}
	return n
}

// editsFor picks the edits that apply to a page: its own, else the "*" ones.
func editsFor(edits map[string][]CellEdit, page int) []CellEdit {
	if e, ok := edits[strconv.Itoa(page)]; ok {
		return e
	}
	return edits["*"]
}

// applyEdits applies the user's edits to a page plan: N is the cell's index
// (1-based, reading order) in the plan before the edits, N 0 adds a box.
// Excluded cells stay in the list (skipped "excluded") so numbers don't move.
func applyEdits(p *pagePlanData, edits []CellEdit) {
	if len(edits) == 0 {
		return
	}
	added := false
	id := nextID(p.cells)
	base := len(p.cells)
	for _, e := range edits {
		switch {
		case e.N >= 1 && e.N <= base:
			c := &p.cells[e.N-1]
			if e.Exclude {
				c.Skipped = "excluded"
			}
			if e.Box.W > 0 && e.Box.H > 0 {
				c.Box, c.Edited = e.Box, true
			}
		case e.N == 0 && !e.Exclude && e.Box.W > 0 && e.Box.H > 0:
			p.cells = append(p.cells, cell{id: id, Box: e.Box, Edited: true, Mode: p.mode, CapSource: cs.CaptionNone})
			id++
			added = true
		}
	}
	for i := range p.cells {
		if p.cells[i].Edited {
			added = true
		}
	}
	if added {
		orderCells(p.cells, p.w, p.h)
	}
}

// markSmall flags cells whose short side is under minSide (px) as too small.
func markSmall(cells []cell, minSide float64) {
	if minSide <= 0 {
		return
	}
	for i := range cells {
		if cells[i].Skipped == "" && math.Min(cells[i].Box.W, cells[i].Box.H) < minSide {
			cells[i].Skipped = "too-small"
		}
	}
}
