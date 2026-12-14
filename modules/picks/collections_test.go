package picks

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// collectionsDoc: 12 photos in setups of 6, 4 and 2. Round 1 likes 0–8;
// Round 2 marks 0–6 good enough (8 not, 7 unanswered); Round 3 cuts 5 and 6;
// the final likes 3, 0, 1, then lets 1 go. Item 2 flips in Round 1.
func collectionsDoc() *Doc {
	d := repDoc(12, 6, 4, 2)
	e := &evs{}
	for i := range 9 {
		e.add(1, i, 1, int64(i))
	}
	e.add(1, 2, -1, 10)
	e.add(1, 2, 1, 11) // second thoughts
	for i := range 7 {
		e.add(2, i, 1, 20)
	}
	e.add(2, 8, -1, 21)
	e.list = append(e.list, FunnelEvent{R: 2, I: 4, V: 1, S: 1, T: 22}) // super liked in Good enough
	e.add(3, 5, -1, 30)
	e.add(3, 6, -1, 31)
	e.add(4, 3, 1, 40)
	e.add(4, 0, 1, 41)
	e.add(4, 1, 1, 42)
	e.add(4, 1, 0, 43) // a close call
	d.Funnel = funnelOf(e)
	return d
}

func TestCollections(t *testing.T) {
	d := collectionsDoc()
	r := BuildReport(d)
	if !slices.Equal(r.Picks, []string{"DSC01004.ARW", "DSC01001.ARW"}) {
		t.Fatalf("picks %v", r.Picks)
	}
	got := map[string]int{}
	names := []string{}
	for _, c := range r.Collections {
		got[c.Folder] = c.Count
		names = append(names, c.Folder)
	}
	want := map[string]int{
		"1 Picks":                   2, // 3, 0
		"2 Close calls":             1, // 1
		"3 Finalists":               2, // 2, 4
		"4 Cut for flaws":           2, // 5, 6
		"5 Liked in the sweep":      2, // 7, 8
		"6 Second thoughts":         2, // 2 (round 1), 1 (the final)
		"7 Best of each set":        2, // see below
		"8 Favourite set - Setup 1": 6,
		"9 Super likes":             1, // 4
	}
	// Best of each set: Setup 1 (0–5) → 0 (picked); Setup 2 (6–9) → 6 (cut for flaws, the highest tier there);
	// Setup 3 (10–11) has no likes.
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s: %d want %d (all %v)", k, got[k], v, got)
		}
	}
	if !slices.IsSorted(names) {
		t.Fatalf("folders out of order: %v", names)
	}
	st := ReplayFunnel(d)
	for _, c := range funnelCollections(d, st, &r) {
		switch c.Folder {
		case "1 Picks":
			if !slices.Equal(c.items, []int{3, 0}) {
				t.Fatalf("picks in pick order: %v", c.items)
			}
		case "7 Best of each set":
			if !slices.Equal(c.items, []int{0, 6}) {
				t.Fatalf("best of each set: %v", c.items)
			}
		case "6 Second thoughts":
			if !slices.Equal(c.items, []int{1, 2}) {
				t.Fatalf("second thoughts: %v", c.items)
			}
		}
	}
	// Tiers 1–5 don't overlap and cover every photo liked in Round 1.
	seen := map[int]bool{}
	for _, c := range funnelCollections(d, st, &r) {
		if c.Folder[0] > '5' {
			continue
		}
		for _, i := range c.items {
			if seen[i] {
				t.Fatalf("item %d in two tiers", i)
			}
			seen[i] = true
		}
	}
	if len(seen) != st.Count1 {
		t.Fatalf("tiers hold %d, liked %d", len(seen), st.Count1)
	}
	// No funnel: none.
	if r := BuildReport(repDoc(4, 4)); len(r.Collections) != 0 || r.Picks == nil || r.Collections == nil {
		t.Fatalf("no funnel: %+v", r)
	}
}

func TestExportCollections(t *testing.T) {
	m := newTestModule(t, Deps{})
	id, _ := shootSession(t, m, 9, 3)
	e := &evs{}
	for i := range 6 {
		e.add(1, i, 1, int64(i))
	}
	for i := range 5 {
		e.add(2, i, 1, 10)
	}
	e.add(3, 4, -1, 20)
	e.add(4, 2, 1, 30)
	e.add(4, 0, 1, 31)
	setFunnel(t, m, id, funnelOf(e))

	// Before Finish: the folders come from Rounds, nothing needs to be picked.
	rec, out, err := runExport(t, m, ExportOptions{ProjectID: id, Report: true, Collections: true})
	if err != nil {
		t.Fatal(err)
	}
	var res ExportResult
	if err := json.Unmarshal(rec.result, &res); err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(res.Folder) != out || len(res.Collections) == 0 || res.Collections[0].Name != "1 Picks" || res.Collections[0].Count != 2 {
		t.Fatalf("result: %+v", res)
	}
	files, _ := os.ReadDir(filepath.Join(res.Folder, "1 Picks"))
	if len(files) != 2 {
		t.Fatalf("1 Picks holds %d files", len(files))
	}
	for _, c := range res.Collections {
		if filepath.Dir(c.Folder) != res.Folder {
			t.Fatalf("%s is not a child of %s", c.Folder, res.Folder)
		}
		files, _ := os.ReadDir(c.Folder)
		if len(files) != c.Count {
			t.Fatalf("%s: %d files, want %d", c.Name, len(files), c.Count)
		}
	}
	about, err := os.ReadFile(filepath.Join(res.Folder, "About these folders.txt"))
	if err != nil || !strings.Contains(string(about), "1 Picks (2): Your final picks.") || !strings.Contains(string(about), "4 Cut for flaws (1)") {
		t.Fatalf("about: %s %v", about, err)
	}
	if res.Report == "" {
		t.Fatal("no report next to the folders")
	}
	// Every copy records its original as the input.
	for p, in := range rec.inputs {
		if strings.Contains(p, "1 Picks") && len(in) != 1 {
			t.Fatalf("lineage of %s: %v", p, in)
		}
	}

	// No Rounds: refused.
	id2, _ := shootSession(t, m, 4, 2)
	if _, _, err := runExport(t, m, ExportOptions{ProjectID: id2, Collections: true}); !isValidation(err) {
		t.Fatalf("no funnel: %v", err)
	}
}
