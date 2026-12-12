package picks

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"testing"
)

var updateFunnel = flag.Bool("update", false, "rewrite core/testdata/picks-rounds.json")

// funnelVector is one shared case: Go writes core/testdata/picks-rounds.json,
// vitest (tools/picks/rounds.test.ts) replays the same file.
type funnelVector struct {
	Name   string        `json:"name"`
	Items  int           `json:"items"`
	Cap1   int           `json:"cap1"`
	Cap3   int           `json:"cap3"`
	Setups []Group       `json:"setups"` // for the sets part
	Chunks bool          `json:"chunks"`
	Events []FunnelEvent `json:"events"`
	Want   funnelWant    `json:"want"`
}

type funnelWant struct {
	Liked1   []int       `json:"liked1"` // item indexes
	Survives []int       `json:"survives"`
	Picked3  []int       `json:"picked3"`
	Count1   int         `json:"count1"`
	Count2   int         `json:"count2"`
	Count3   int         `json:"count3"`
	Sets     []FunnelSet `json:"sets"`
}

func ev(r, i, v int) FunnelEvent { return FunnelEvent{R: r, I: i, V: v} }

func funnelCases() []funnelVector {
	likes := func(r int, ids ...int) []FunnelEvent {
		out := []FunnelEvent{}
		for _, i := range ids {
			out = append(out, ev(r, i, 1))
		}
		return out
	}
	cat := func(parts ...[]FunnelEvent) []FunnelEvent {
		out := []FunnelEvent{}
		for _, p := range parts {
			out = append(out, p...)
		}
		return out
	}
	setups := []Group{{ID: 0, Name: "Setup 1", Items: []int{0, 1, 2, 3}}, {ID: 1, Name: "Setup 2", Items: []int{4, 5, 6}}, {ID: 2, Name: "", Items: []int{9, 8}}}
	return []funnelVector{
		{Name: "empty", Items: 5, Cap1: 400, Cap3: 20},
		{Name: "likes and dislikes in round 1", Items: 6, Cap1: 400, Cap3: 20, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 1, -1), ev(1, 2, 1), ev(1, 3, 0)}},
		{Name: "clear a like", Items: 4, Cap1: 400, Cap3: 20, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 1, 1), ev(1, 0, 0)}},
		{Name: "dislike after like", Items: 4, Cap1: 400, Cap3: 20, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 0, -1)}},
		{Name: "like twice counts once", Items: 4, Cap1: 2, Cap3: 20, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 0, 1), ev(1, 1, 1), ev(1, 2, 1)}},
		{Name: "round 1 cap refuses the extra like", Items: 6, Cap1: 3, Cap3: 20, Events: likes(1, 0, 1, 2, 3, 4)},
		{Name: "cap frees up after an unlike", Items: 6, Cap1: 3, Cap3: 20, Events: cat(likes(1, 0, 1, 2), []FunnelEvent{ev(1, 3, 1), ev(1, 1, 0), ev(1, 3, 1)})},
		{Name: "round 2 cut", Items: 5, Cap1: 400, Cap3: 20, Events: cat(likes(1, 0, 1, 2), []FunnelEvent{ev(2, 1, -1)})},
		{Name: "round 2 cut then keep", Items: 5, Cap1: 400, Cap3: 20, Events: cat(likes(1, 0, 1), []FunnelEvent{ev(2, 1, -1), ev(2, 1, 1)})},
		{Name: "round 2 vote on a photo not liked is ignored", Items: 5, Cap1: 400, Cap3: 20, Events: cat(likes(1, 0), []FunnelEvent{ev(2, 3, -1), ev(1, 3, 1)})},
		{Name: "round 3 likes", Items: 6, Cap1: 400, Cap3: 20, Events: cat(likes(1, 0, 1, 2, 3), likes(3, 1, 3))},
		{Name: "round 3 cap", Items: 8, Cap1: 400, Cap3: 2, Events: cat(likes(1, 0, 1, 2, 3, 4), likes(3, 0, 1, 2))},
		{Name: "round 3 like on a cut photo is ignored", Items: 5, Cap1: 400, Cap3: 20, Events: cat(likes(1, 0, 1), []FunnelEvent{ev(2, 1, -1)}, likes(3, 1, 0))},
		{Name: "round 3 like on a photo never liked is ignored", Items: 5, Cap1: 400, Cap3: 20, Events: cat(likes(1, 0), likes(3, 2))},
		{Name: "unlike in round 1 after round 3 drops the pick", Items: 5, Cap1: 400, Cap3: 20, Events: cat(likes(1, 0, 1), likes(3, 0, 1), []FunnelEvent{ev(1, 1, 0)})},
		{Name: "re-like in round 1 brings the pick back", Items: 5, Cap1: 400, Cap3: 20, Events: cat(likes(1, 0, 1), likes(3, 0, 1), []FunnelEvent{ev(1, 1, 0), ev(1, 1, 1)})},
		{Name: "cut in round 2 after round 3 drops the pick", Items: 5, Cap1: 400, Cap3: 20, Events: cat(likes(1, 0, 1), likes(3, 0, 1), []FunnelEvent{ev(2, 0, -1)})},
		{Name: "a dropped pick frees round 3's cap", Items: 6, Cap1: 400, Cap3: 2, Events: cat(likes(1, 0, 1, 2), likes(3, 0, 1), []FunnelEvent{ev(2, 0, -1)}, likes(3, 2))},
		{Name: "coming back over the cap keeps the earliest", Items: 6, Cap1: 400, Cap3: 2, Events: cat(likes(1, 0, 1, 2), likes(3, 0, 1), []FunnelEvent{ev(2, 0, -1)}, likes(3, 2), []FunnelEvent{ev(2, 0, 1)})},
		{Name: "round 3 dislike and clear", Items: 5, Cap1: 400, Cap3: 20, Events: cat(likes(1, 0, 1, 2), []FunnelEvent{ev(3, 0, 1), ev(3, 1, -1), ev(3, 0, 0)})},
		{Name: "round 3 like at the cap after a clear", Items: 6, Cap1: 400, Cap3: 1, Events: cat(likes(1, 0, 1), []FunnelEvent{ev(3, 0, 1), ev(3, 1, 1), ev(3, 0, 0), ev(3, 1, 1)})},
		{Name: "out of range events are skipped", Items: 3, Cap1: 400, Cap3: 20, Events: []FunnelEvent{ev(1, 5, 1), ev(4, 0, 1), ev(1, 0, 2), ev(1, -1, 1), ev(1, 1, 1)}},
		{Name: "round 1 cap of 1", Items: 4, Cap1: 1, Cap3: 1, Events: cat(likes(1, 2, 0), likes(3, 2))},
		{Name: "cap1 lowered below the likes keeps them", Items: 6, Cap1: 2, Cap3: 20, Events: likes(1, 0, 1, 2)},
		{Name: "whole funnel", Items: 10, Cap1: 6, Cap3: 2, Events: cat(likes(1, 0, 2, 3, 5, 7, 8, 9), []FunnelEvent{ev(1, 1, -1), ev(2, 2, -1), ev(2, 5, -1)}, likes(3, 3, 7, 0))},
		{Name: "sets from setups with ungrouped", Items: 10, Cap1: 400, Cap3: 20, Setups: setups},
		{Name: "sets as chunks when asked", Items: 65, Cap1: 400, Cap3: 20, Setups: setups, Chunks: true},
		{Name: "sets as chunks without setups", Items: 31, Cap1: 400, Cap3: 20},
	}
}

func runFunnelVector(c funnelVector) funnelWant {
	d := &Doc{Items: make([]Item, c.Items), Setups: c.Setups, Funnel: &Funnel{Version: FunnelVersion, Cap1: c.Cap1, Cap3: c.Cap3, Round: 1, Reached: 1, Events: c.Events}}
	st := ReplayFunnel(d)
	idx := func(b []bool) []int {
		out := []int{}
		for i, v := range b {
			if v {
				out = append(out, i)
			}
		}
		return out
	}
	return funnelWant{Liked1: idx(st.Liked1), Survives: idx(st.Survives), Picked3: idx(st.Picked3), Count1: st.Count1, Count2: st.Count2, Count3: st.Count3, Sets: FunnelSets(d, c.Chunks)}
}

func TestWriteRoundsVectors(t *testing.T) {
	cases := funnelCases()
	for i := range cases {
		cases[i].Want = runFunnelVector(cases[i])
	}
	b, err := json.MarshalIndent(cases, "", " ")
	if err != nil {
		t.Fatal(err)
	}
	b = append(b, '\n')
	path := filepath.Join("..", "..", "core", "testdata", "picks-rounds.json")
	if *updateFunnel {
		if err := os.WriteFile(path, b, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read vectors (run with -update): %v", err)
	}
	if !bytes.Equal(bytes.ReplaceAll(got, []byte("\r\n"), []byte("\n")), b) {
		t.Fatal("core/testdata/picks-rounds.json is stale: go test ./modules/picks -run TestWriteRoundsVectors -update")
	}
}

func TestFunnelReplaySpotChecks(t *testing.T) {
	want := map[string]funnelWant{}
	for _, c := range funnelCases() {
		want[c.Name] = runFunnelVector(c)
	}
	check := func(name string, picked []int, count1 int) {
		t.Helper()
		w := want[name]
		if len(w.Picked3) != len(picked) || w.Count1 != count1 {
			t.Fatalf("%s: picked %v count1 %d, want %v %d", name, w.Picked3, w.Count1, picked, count1)
		}
		for i := range picked {
			if w.Picked3[i] != picked[i] {
				t.Fatalf("%s: picked %v, want %v", name, w.Picked3, picked)
			}
		}
	}
	check("round 1 cap refuses the extra like", nil, 3)
	check("cap frees up after an unlike", nil, 3)
	check("round 3 cap", []int{0, 1}, 5)
	check("re-like in round 1 brings the pick back", []int{0, 1}, 2)
	check("coming back over the cap keeps the earliest", []int{0, 1}, 3)
	check("whole funnel", []int{3, 7}, 6)
	if s := want["sets from setups with ungrouped"].Sets; len(s) != 4 || s[2].Name != "Not grouped" || s[3].Name != "Setup 3" || s[3].Items[0] != 8 {
		t.Fatalf("sets: %+v", s)
	}
	if s := want["sets as chunks without setups"].Sets; len(s) != 2 || s[1].Name != "Photos 31–31" || s[1].Key != -1001 {
		t.Fatalf("chunks: %+v", s)
	}
}

func TestFunnelNormalize(t *testing.T) {
	d := &Doc{Target: 20, Items: make([]Item, 3), Funnel: &Funnel{Round: 9, Seen1: 10, Visited2: []int{2, 2, 1}, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 7, 1), ev(5, 0, 1)}}}
	d.Normalize()
	f := d.Funnel
	if f.Version != FunnelVersion || f.Cap1 != DefaultCap1(3) || f.Cap3 != 20 || f.Round != 4 || f.Reached != 4 || f.Seen1 != 2 || len(f.Events) != 1 || len(f.Visited2) != 2 {
		t.Fatalf("normalize: %+v", f)
	}
}

func TestFunnelCap1Default(t *testing.T) {
	for n, want := range map[int]int{1: 1, 3: 2, 4: 3, 1300: 867, 1284: 856} {
		if got := DefaultCap1(n); got != want {
			t.Fatalf("DefaultCap1(%d) = %d, want %d", n, got, want)
		}
	}
	// A version 1 funnel at the old 400 default is raised; one the user set elsewhere is kept.
	old := &Doc{Target: 20, Items: make([]Item, 1300), Funnel: &Funnel{Version: 1, Cap1: 400}}
	old.Normalize()
	if old.Funnel.Cap1 != 867 || old.Funnel.Version != FunnelVersion {
		t.Fatalf("v1 at 400: %+v", old.Funnel)
	}
	mine := &Doc{Target: 20, Items: make([]Item, 1300), Funnel: &Funnel{Version: 1, Cap1: 250}}
	mine.Normalize()
	if mine.Funnel.Cap1 != 250 {
		t.Fatalf("v1 at 250: %+v", mine.Funnel)
	}
	// Version 2 keeps a deliberate 400.
	v2 := &Doc{Target: 20, Items: make([]Item, 1300), Funnel: &Funnel{Version: 2, Cap1: 400}}
	v2.Normalize()
	if v2.Funnel.Cap1 != 400 {
		t.Fatalf("v2 at 400: %+v", v2.Funnel)
	}
}
