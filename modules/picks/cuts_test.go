package picks

import (
	"math"
	"testing"
)

// unit returns a unit vector mostly along axis k, nudged by j so frames in a
// setup aren't identical.
func unit(k, j int) []float32 {
	v := make([]float32, 8)
	v[k] = 1
	v[(k+1)%8] = float32(0.05 * float64(j%3))
	var n float64
	for _, x := range v {
		n += float64(x * x)
	}
	for i := range v {
		v[i] = float32(float64(v[i]) / math.Sqrt(n))
	}
	return v
}

func TestSetupCutsFindsSetupChanges(t *testing.T) {
	// Three setups of 20, 30 and 25 frames.
	var feats []feature
	for s, n := range []int{20, 30, 25} {
		for j := 0; j < n; j++ {
			feats = append(feats, feature{ok: true, vec: unit(s, j)})
		}
	}
	order := make([]int, len(feats))
	for i := range order {
		order[i] = i
	}
	cuts := setupCuts(order, feats)
	if len(cuts) != 2 || !cuts[20] || !cuts[50] {
		t.Fatalf("cuts = %v, want 20 and 50", cuts)
	}
	// One unreadable frame inside a setup doesn't cut it.
	feats[10] = feature{}
	if cuts := setupCuts(order, feats); len(cuts) != 2 {
		t.Fatalf("with an unreadable frame: cuts = %v", cuts)
	}
}
