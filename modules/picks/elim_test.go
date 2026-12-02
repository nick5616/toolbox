package picks

import (
	"strings"
	"testing"
)

func elimDoc() Doc {
	d := NewDoc("Shoot", []string{"/p/a.jpg", "/p/b.jpg", "/p/c.jpg", "/p/d.jpg", "/p/e.jpg", "/p/f.jpg"}, 2)
	d.Elim = goodElim()
	return d
}

// goodElim is a log with a heat, a jump and a final that checks out.
func goodElim() *Elimination {
	return &Elimination{
		Version:  ElimVersion,
		Groups:   [][]int{{0, 1, 2}, {3, 4, 5}},
		Setups:   []int{-1, -1},
		Target:   2,
		HeatSize: 24,
		Entries: []ElimEntry{
			{Kind: ElimHeatKind, Cards: []int{0, 1, 2}, Out: []int{2}, At: 10},
			{Kind: ElimToMerge, Cards: []int{}, Out: []int{}, At: 11},
			{Kind: ElimToFinal, Cards: []int{}, Out: []int{}, At: 12},
			{Kind: ElimHeatKind, Cards: []int{0, 1, 3, 4, 5}, Out: []int{1, 4, 5}, At: 13},
		},
		Started: 9,
		Done:    13,
	}
}

func TestEliminationCheck(t *testing.T) {
	if msg := goodElim().check(6, 0); msg != "" {
		t.Fatalf("good log: %s", msg)
	}
	empty := goodElim()
	empty.Entries, empty.Done = []ElimEntry{}, 0
	if msg := empty.check(6, 0); msg != "" {
		t.Fatalf("no entries: %s", msg)
	}
	cases := []struct {
		name string
		edit func(e *Elimination)
		want string
	}{
		{"version", func(e *Elimination) { e.Version = 2 }, "another version"},
		{"setups length", func(e *Elimination) { e.Setups = []int{-1} }, "don't match"},
		{"empty group", func(e *Elimination) { e.Groups = [][]int{{0, 1, 2}, {}}; e.Entries = nil; e.Done = 0 }, "empty set"},
		{"duplicate item", func(e *Elimination) { e.Groups = [][]int{{0, 1, 2}, {2, 4, 5}} }, "missing picture"},
		{"item out of range", func(e *Elimination) { e.Groups = [][]int{{0, 1, 2}, {3, 4, 6}} }, "missing picture"},
		{"negative item", func(e *Elimination) { e.Groups = [][]int{{0, 1, 2}, {3, 4, -1}} }, "missing picture"},
		{"setup out of range", func(e *Elimination) { e.Setups = []int{-1, 0} }, "missing setup"},
		{"setup below -1", func(e *Elimination) { e.Setups = []int{-2, -1} }, "missing setup"},
		{"target zero", func(e *Elimination) { e.Target = 0 }, "number of picks"},
		{"target above total", func(e *Elimination) { e.Target = 7 }, "number of picks"},
		{"heat size low", func(e *Elimination) { e.HeatSize = MinHeat - 1 }, "heat size"},
		{"heat size high", func(e *Elimination) { e.HeatSize = MaxHeat + 1 }, "heat size"},
		{"too long", func(e *Elimination) {
			e.Entries = make([]ElimEntry, MaxElimEntries+1)
			for i := range e.Entries {
				e.Entries[i] = ElimEntry{Kind: ElimToMerge, Cards: []int{}, Out: []int{}}
			}
			e.Done = 0
		}, "too long"},
		{"unknown kind", func(e *Elimination) { e.Entries[1].Kind = "later"; e.Done = 0 }, "unknown step"},
		{"heat without cards", func(e *Elimination) { e.Entries[0].Cards = []int{}; e.Entries[0].Out = []int{} }, "shows no pictures"},
		{"duplicate card", func(e *Elimination) { e.Entries[0].Cards = []int{0, 0, 1}; e.Entries[0].Out = []int{} }, "isn't in it"},
		{"card outside the groups", func(e *Elimination) { e.Entries[0].Cards = []int{0, 1, 9} }, "isn't in it"},
		{"card already out", func(e *Elimination) { e.Entries[3].Cards = []int{0, 1, 2, 3} }, "isn't in it"},
		{"out not shown", func(e *Elimination) { e.Entries[0].Out = []int{5} }, "didn't show"},
		{"out twice in one heat", func(e *Elimination) { e.Entries[0].Out = []int{2, 2} }, "didn't show"},
		{"nobody left", func(e *Elimination) {
			e.Entries = []ElimEntry{
				{Kind: ElimHeatKind, Cards: []int{0, 1, 2}, Out: []int{0, 1, 2}},
				{Kind: ElimHeatKind, Cards: []int{3, 4, 5}, Out: []int{3, 4, 5}},
			}
			e.Done = 0
		}, "left nobody"},
		{"jump with cards", func(e *Elimination) { e.Entries[1].Cards = []int{0} }, "jump can't hold"},
		{"jump with out", func(e *Elimination) { e.Entries[2].Out = []int{0} }, "jump can't hold"},
		{"done after a jump", func(e *Elimination) { e.Entries = e.Entries[:2] }, "final is missing"},
		{"done without entries", func(e *Elimination) { e.Entries = []ElimEntry{} }, "final is missing"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e := goodElim()
			c.edit(e)
			msg := e.check(6, 0)
			if msg == "" {
				t.Fatal("accepted")
			}
			if !strings.Contains(msg, c.want) {
				t.Fatalf("message %q lacks %q", msg, c.want)
			}
		})
	}
}

func TestEliminationSetupIndexUsesDocSetups(t *testing.T) {
	e := goodElim()
	e.Setups = []int{0, 1}
	if msg := e.check(6, 2); msg != "" {
		t.Fatalf("setups 0 and 1 of 2: %s", msg)
	}
	if msg := e.check(6, 1); msg == "" {
		t.Fatal("setup 1 of 1 accepted")
	}
}

func TestDocValidateChecksTheElimination(t *testing.T) {
	d := elimDoc()
	if err := d.Validate(); err != nil {
		t.Fatalf("good document: %v", err)
	}
	bad := elimDoc()
	bad.Elim.Target = 99
	if err := bad.Validate(); err == nil {
		t.Fatal("a bad elimination validated")
	} else if !strings.Contains(err.Error(), "number of picks") {
		t.Fatalf("unexpected error: %v", err)
	}
	outOfRange := elimDoc()
	outOfRange.Elim.Groups = [][]int{{0, 1, 2}, {3, 4, 5, 6}}
	if err := outOfRange.Validate(); err == nil {
		t.Fatal("an elimination past the pictures validated")
	}
	none := elimDoc()
	none.Elim = nil
	if err := none.Validate(); err != nil {
		t.Fatalf("no elimination: %v", err)
	}
}

func TestNormalizeFillsEliminationLists(t *testing.T) {
	d := elimDoc()
	d.Elim.Groups = [][]int{nil, {1}}
	d.Elim.Setups = nil
	d.Elim.Entries = []ElimEntry{{Kind: ElimToMerge}}
	d.Normalize()
	if d.Elim.Groups[0] == nil || d.Elim.Setups == nil || d.Elim.Entries[0].Cards == nil || d.Elim.Entries[0].Out == nil {
		t.Fatalf("nil lists left: %+v", d.Elim)
	}
}
