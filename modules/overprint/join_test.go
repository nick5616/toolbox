package overprint

import (
	"testing"

	"toolbox/core/arrange"
)

func TestJoinSplits(t *testing.T) {
	a := arrange.Block{ID: "a", Source: "v", Bar: 2, Bars: 1.3125, Offset: 4}
	b := arrange.Block{ID: "b", Source: "v", Bar: 3.3125, Bars: 2, Offset: 5.3125}
	if got := joinSplits([]arrange.Block{a, b}); len(got) != 1 || got[0].Bars != 3.3125 {
		t.Fatalf("a split should play as one block: %+v", got)
	}
	b.Offset = 9
	if got := joinSplits([]arrange.Block{a, b}); len(got) != 2 {
		t.Fatalf("other material must stay its own block: %+v", got)
	}
}
