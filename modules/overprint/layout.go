package overprint

// The press gives a print one of ten layouts from its seed
// (blocks/looks/press layoutFor). The wall wants nine different ones, so it
// needs to know which a seed will be. layout_test holds the two together.

var layouts = []string{"round", "split", "petals", "bands", "nested", "scattered", "weave", "spiral", "rays", "mirror"}

// layoutOf mirrors blocks/looks: all[floor(hash(seed, 1) * 10)].
func layoutOf(seed int64) string {
	h := uint32(seed)*0x27d4eb2d ^ uint32(1)*0x165667b1
	h = (h ^ h>>15) * 0x85ebca6b
	h = (h ^ h>>13) * 0xc2b2ae35
	return layouts[int(float64(h^h>>16)/4294967296*float64(len(layouts)))]
}

// seedFor is the first seed from start that gives a layout.
func seedFor(layout string, start int64) int64 {
	for s := max(start, 1); ; s++ {
		if layoutOf(s) == layout {
			return s
		}
	}
}
