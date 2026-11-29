package picks

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"unicode"

	cs "toolbox/core/contactsheet"
)

// Grouping thresholds (SPEC §4.4).
const (
	burstMaxHamming = 12 // dHash bits (look only)
	burstMaxGap     = 2  // camera numbers
	// With SigLIP vectors (calibrated 2026-11-28 on a real 1,284-picture
	// shoot, where consecutive frames sit at a median cosine of 0.97, so a
	// plain cosine cut merges whole setups): a burst link needs a close look
	// (dHash ≤ 10) or a very close meaning with a similar look.
	burstVecHamming    = 10
	burstVecCosine     = 0.97
	burstVecLooseHam   = 16
	setupWindow        = 6     // pictures on each side of a candidate cut
	setupNeighbourhood = 8     // a cut is the lowest within ±8 pictures
	setupMaxCross      = 0.905 // mean cosine across the cut (≈ the 10th percentile there)
	setupMinLen        = 8     // pictures
	// setupMaxLayout is the colour-layout distance (mean absolute difference,
	// 0..1) above which a burst starts a new setup when only the look is
	// known. Calibrated on fixture photos (TestSetupThreshold): pictures
	// of one setup sit under 0.091 apart, neighbouring setups over 0.107.
	setupMaxLayout = 0.10
)

// cameraNumber is the last run of digits in a camera name's stem
// ("DSC09967.ARW" -> 9967).
func cameraNumber(camera string) (int, bool) {
	stem := cs.StemOf(camera)
	end := -1
	for i := len(stem) - 1; i >= 0; i-- {
		if stem[i] >= '0' && stem[i] <= '9' {
			if end < 0 {
				end = i + 1
			}
			continue
		}
		if end >= 0 {
			n, err := strconv.Atoi(stem[i+1 : end])
			return n, err == nil
		}
	}
	if end >= 0 {
		n, err := strconv.Atoi(stem[:end])
		return n, err == nil
	}
	return 0, false
}

// naturalLess compares names case-insensitively with digit runs as numbers.
func naturalLess(a, b string) bool {
	a, b = strings.ToLower(a), strings.ToLower(b)
	for a != "" && b != "" {
		da, db := unicode.IsDigit(rune(a[0])), unicode.IsDigit(rune(b[0]))
		if da && db {
			i, j := 0, 0
			for i < len(a) && unicode.IsDigit(rune(a[i])) {
				i++
			}
			for j < len(b) && unicode.IsDigit(rune(b[j])) {
				j++
			}
			na, nb := strings.TrimLeft(a[:i], "0"), strings.TrimLeft(b[:j], "0")
			if len(na) != len(nb) {
				return len(na) < len(nb)
			}
			if na != nb {
				return na < nb
			}
			a, b = a[i:], b[j:]
			continue
		}
		if a[0] != b[0] {
			return a[0] < b[0]
		}
		a, b = a[1:], b[1:]
	}
	return len(a) < len(b)
}

// shootingOrder returns item indexes in shooting order: by camera number when
// every picture has one, else by natural order of the camera name.
func shootingOrder(items []Item) []int {
	idx := make([]int, len(items))
	nums := make([]int, len(items))
	all := true
	for i := range items {
		idx[i] = i
		n, ok := cameraNumber(items[i].Camera)
		nums[i] = n
		all = all && ok
	}
	sort.SliceStable(idx, func(x, y int) bool {
		a, b := idx[x], idx[y]
		if all && nums[a] != nums[b] {
			return nums[a] < nums[b]
		}
		if items[a].Camera != items[b].Camera {
			return naturalLess(items[a].Camera, items[b].Camera)
		}
		return false
	})
	return idx
}

// shootingRank is the inverse of shootingOrder: rank[item] = position.
func shootingRank(items []Item) []int {
	rank := make([]int, len(items))
	for pos, i := range shootingOrder(items) {
		rank[i] = pos
	}
	return rank
}

// grouping is the result of groupItems.
type grouping struct {
	setups, bursts []Group
	setupOf        []int // per item
	burstOf        []int
	usedVectors    bool
}

func meanLayout(ls [][]float32) []float32 {
	if len(ls) == 0 {
		return nil
	}
	out := make([]float32, len(ls[0]))
	for _, l := range ls {
		for i, v := range l {
			out[i] += v
		}
	}
	for i := range out {
		out[i] /= float32(len(ls))
	}
	return out
}

// groupItems builds bursts (consecutive look-alikes) and setups (contiguous
// runs of bursts). feats is parallel to items; a picture that couldn't be
// read is its own burst and never splits a setup.
func groupItems(items []Item, feats []feature) grouping {
	g := grouping{setupOf: make([]int, len(items)), burstOf: make([]int, len(items)), setups: []Group{}, bursts: []Group{}}
	order := shootingOrder(items)
	haveVec := len(items) > 0
	for _, f := range feats {
		if f.ok && len(f.vec) == 0 {
			haveVec = false
		}
	}
	anyOK := false
	for _, f := range feats {
		anyOK = anyOK || f.ok
	}
	g.usedVectors = haveVec && anyOK

	similar := func(a, b int) bool {
		fa, fb := feats[a], feats[b]
		if !fa.ok || !fb.ok {
			return false
		}
		d := fa.hash.Distance(fb.hash)
		if !g.usedVectors {
			return d <= burstMaxHamming
		}
		return d <= burstVecHamming || (d <= burstVecLooseHam && cosine(fa.vec, fb.vec) >= burstVecCosine)
	}
	var cuts map[int]bool // positions in order that start a new setup (vectors)
	if g.usedVectors {
		cuts = setupCuts(order, feats)
	}

	// Bursts.
	var cur []int
	flush := func() {
		if len(cur) > 0 {
			g.bursts = append(g.bursts, Group{ID: len(g.bursts), Items: cur})
			cur = nil
		}
	}
	for pos, i := range order {
		if pos > 0 {
			prev := order[pos-1]
			split := !similar(prev, i) || cuts[pos]
			if !split {
				na, oka := cameraNumber(items[prev].Camera)
				nb, okb := cameraNumber(items[i].Camera)
				if oka && okb && nb-na > burstMaxGap {
					split = true
				}
			}
			if split {
				flush()
			}
		}
		cur = append(cur, i)
	}
	flush()
	for bi, b := range g.bursts {
		for _, i := range b.Items {
			g.burstOf[i] = bi
		}
	}

	// Setups: contiguous runs of bursts; a burst joins the running setup
	// unless it differs from the setup so far.
	type centroid struct {
		layouts [][]float32
		vecs    [][]float32
	}
	burstCentroid := func(b Group) (centroid, bool) {
		var c centroid
		for _, i := range b.Items {
			if feats[i].ok {
				c.layouts = append(c.layouts, feats[i].layout)
				if g.usedVectors {
					c.vecs = append(c.vecs, feats[i].vec)
				}
			}
		}
		return c, len(c.layouts) > 0
	}
	var setupC centroid
	var setupItems []int
	closeSetup := func() {
		if len(setupItems) > 0 {
			id := len(g.setups)
			g.setups = append(g.setups, Group{ID: id, Name: fmt.Sprintf("Setup %d", id+1), Items: setupItems})
			setupItems = nil
			setupC = centroid{}
		}
	}
	posOf := make(map[int]int, len(order))
	for pos, i := range order {
		posOf[i] = pos
	}
	for _, b := range g.bursts {
		if g.usedVectors {
			if len(b.Items) > 0 && cuts[posOf[b.Items[0]]] {
				closeSetup()
			}
			setupItems = append(setupItems, b.Items...)
			continue
		}
		c, ok := burstCentroid(b)
		if ok && len(setupC.layouts) > 0 {
			var differs bool
			differs = layoutDistance(meanLayout(c.layouts), meanLayout(setupC.layouts)) > setupMaxLayout
			if differs {
				closeSetup()
			}
		}
		if ok {
			setupC.layouts = append(setupC.layouts, meanLayout(c.layouts))
			if g.usedVectors {
				setupC.vecs = append(setupC.vecs, meanLayout(c.vecs))
			}
		}
		setupItems = append(setupItems, b.Items...)
	}
	closeSetup()
	for si, s := range g.setups {
		for _, i := range s.Items {
			g.setupOf[i] = si
		}
	}
	return g
}

// setupCuts finds where setups change in shooting order, from SigLIP
// vectors: at each position the mean cosine between the setupWindow
// pictures before and after it; a cut is a local minimum (within
// ±setupNeighbourhood) under setupMaxCross, at least setupMinLen pictures
// after the previous cut. Unreadable pictures don't count.
func setupCuts(order []int, feats []feature) map[int]bool {
	n := len(order)
	cross := make([]float64, n)
	for p := range cross {
		cross[p] = 2 // "no cut here"
	}
	for p := setupWindow; p <= n-setupWindow; p++ {
		var sum float64
		cnt := 0
		for a := p - setupWindow; a < p; a++ {
			fa := feats[order[a]]
			if !fa.ok || len(fa.vec) == 0 {
				continue
			}
			for b := p; b < p+setupWindow; b++ {
				fb := feats[order[b]]
				if !fb.ok || len(fb.vec) == 0 {
					continue
				}
				sum += cosine(fa.vec, fb.vec)
				cnt++
			}
		}
		if cnt > 0 {
			cross[p] = sum / float64(cnt)
		}
	}
	cuts := map[int]bool{}
	last := 0
	for p := setupWindow; p <= n-setupWindow; p++ {
		if cross[p] >= setupMaxCross || p-last < setupMinLen || n-p < setupMinLen/2 {
			continue
		}
		lowest := true
		for q := max(setupWindow, p-setupNeighbourhood); q <= min(n-setupWindow, p+setupNeighbourhood); q++ {
			if cross[q] < cross[p] || (cross[q] == cross[p] && q < p) {
				lowest = false
				break
			}
		}
		if lowest {
			cuts[p] = true
			last = p
		}
	}
	return cuts
}
