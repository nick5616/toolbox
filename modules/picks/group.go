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
	burstMaxHamming = 12   // dHash bits
	burstMinCosine  = 0.92 // SigLIP vectors
	burstMaxGap     = 2    // camera numbers
	setupMinCosine  = 0.80 // burst centroid vs the setup so far (vectors)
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
		if fa.hash.Distance(fb.hash) <= burstMaxHamming {
			return true
		}
		return g.usedVectors && cosine(fa.vec, fb.vec) >= burstMinCosine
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
			split := !similar(prev, i)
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
	for _, b := range g.bursts {
		c, ok := burstCentroid(b)
		if ok && len(setupC.layouts) > 0 {
			var differs bool
			if g.usedVectors {
				differs = cosine(meanLayout(c.vecs), meanLayout(setupC.vecs)) < setupMinCosine
			} else {
				differs = layoutDistance(meanLayout(c.layouts), meanLayout(setupC.layouts)) > setupMaxLayout
			}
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
