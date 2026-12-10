package foundry

import "testing"

func TestStripItemID(t *testing.T) {
	for in, want := range map[string]string{
		"F-1: Add subtract":  "Add subtract",
		"f-1 - Add subtract": "Add subtract",
		"F-12: x":            "F-12: x", // another item's ID stays
		"Add subtract":       "Add subtract",
		"F-1":                "F-1",
	} {
		id := "F-1"
		if got := stripItemID(in, id); got != want {
			t.Errorf("%q → %q, want %q", in, got, want)
		}
	}
}
