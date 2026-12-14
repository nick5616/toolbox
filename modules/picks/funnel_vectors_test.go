package picks

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

var updateFunnel = flag.Bool("update", false, "rewrite core/testdata/picks-rounds.json")

// funnelVector is one shared case: Go writes core/testdata/picks-rounds.json,
// vitest (tools/picks/rounds.test.ts) replays the same file.
type funnelVector struct {
	Name   string        `json:"name"`
	Items  int           `json:"items"`
	Cap1   int           `json:"cap1"`
	Cap4   int           `json:"cap4"`
	Setups []Group       `json:"setups"` // for the sets part
	Chunks bool          `json:"chunks"`
	Events []FunnelEvent `json:"events"`
	Want   funnelWant    `json:"want"`
}

type funnelWant struct {
	Liked1   []int       `json:"liked1"` // item indexes
	Good2    []int       `json:"good2"`
	Survives []int       `json:"survives"`
	Picked   []int       `json:"picked"`
	Count1   int         `json:"count1"`
	Count2   int         `json:"count2"`
	Count3   int         `json:"count3"`
	Count4   int         `json:"count4"`
	Sets     []FunnelSet `json:"sets"`
	// Super[r-1]: items whose standing vote in round r is a super like.
	Super [4][]int `json:"super"`
}

func ev(r, i, v int) FunnelEvent { return FunnelEvent{R: r, I: i, V: v} }

// sup is a super like.
func sup(r, i int) FunnelEvent { return FunnelEvent{R: r, I: i, V: 1, S: 1} }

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
		{Name: "empty", Items: 5, Cap1: 400, Cap4: 20},
		{Name: "likes and dislikes in round 1", Items: 6, Cap1: 400, Cap4: 20, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 1, -1), ev(1, 2, 1), ev(1, 3, 0)}},
		{Name: "clear a like", Items: 4, Cap1: 400, Cap4: 20, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 1, 1), ev(1, 0, 0)}},
		{Name: "dislike after like", Items: 4, Cap1: 400, Cap4: 20, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 0, -1)}},
		{Name: "like twice counts once", Items: 4, Cap1: 2, Cap4: 20, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 0, 1), ev(1, 1, 1), ev(1, 2, 1)}},
		{Name: "round 1 cap refuses the extra like", Items: 6, Cap1: 3, Cap4: 20, Events: likes(1, 0, 1, 2, 3, 4)},
		{Name: "cap frees up after an unlike", Items: 6, Cap1: 3, Cap4: 20, Events: cat(likes(1, 0, 1, 2), []FunnelEvent{ev(1, 3, 1), ev(1, 1, 0), ev(1, 3, 1)})},
		{Name: "round 2 nothing marked goes nowhere", Items: 5, Cap1: 400, Cap4: 20, Events: likes(1, 0, 1, 2)},
		{Name: "round 2 good enough", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1, 2), likes(2, 0, 2))},
		{Name: "round 2 not, then good", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1), []FunnelEvent{ev(2, 1, -1), ev(2, 0, 1), ev(2, 1, 1), ev(2, 0, 0)})},
		{Name: "round 2 vote on a photo not liked is ignored", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0), likes(2, 3), []FunnelEvent{ev(1, 3, 1)})},
		{Name: "round 3 cut", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1, 2), likes(2, 0, 1, 2), []FunnelEvent{ev(3, 1, -1)})},
		{Name: "round 3 cut then keep", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1), likes(2, 0, 1), []FunnelEvent{ev(3, 1, -1), ev(3, 1, 1)})},
		{Name: "round 3 cut on a photo not good enough is ignored", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1), likes(2, 0), []FunnelEvent{ev(3, 1, -1), ev(2, 1, 1)})},
		{Name: "final likes", Items: 6, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1, 2, 3), likes(2, 0, 1, 2, 3), likes(4, 1, 3))},
		{Name: "final cap", Items: 8, Cap1: 400, Cap4: 2, Events: cat(likes(1, 0, 1, 2, 3, 4), likes(2, 0, 1, 2, 3, 4), likes(4, 0, 1, 2))},
		{Name: "final like on a cut photo is ignored", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1), likes(2, 0, 1), []FunnelEvent{ev(3, 1, -1)}, likes(4, 1, 0))},
		{Name: "final like on a photo not good enough is ignored", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1), likes(2, 0), likes(4, 1, 0))},
		{Name: "final like on a photo never liked is ignored", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0), likes(2, 0), likes(4, 2))},
		{Name: "unlike in round 1 after the final drops the pick", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1), likes(2, 0, 1), likes(4, 0, 1), []FunnelEvent{ev(1, 1, 0)})},
		{Name: "re-like in round 1 brings the pick back", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1), likes(2, 0, 1), likes(4, 0, 1), []FunnelEvent{ev(1, 1, 0), ev(1, 1, 1)})},
		{Name: "not good enough after the final drops the pick", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1), likes(2, 0, 1), likes(4, 0, 1), []FunnelEvent{ev(2, 0, -1)})},
		{Name: "cut in round 3 after the final drops the pick", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1), likes(2, 0, 1), likes(4, 0, 1), []FunnelEvent{ev(3, 0, -1)})},
		{Name: "a dropped pick frees the final's cap", Items: 6, Cap1: 400, Cap4: 2, Events: cat(likes(1, 0, 1, 2), likes(2, 0, 1, 2), likes(4, 0, 1), []FunnelEvent{ev(3, 0, -1)}, likes(4, 2))},
		{Name: "coming back over the cap keeps the earliest", Items: 6, Cap1: 400, Cap4: 2, Events: cat(likes(1, 0, 1, 2), likes(2, 0, 1, 2), likes(4, 0, 1), []FunnelEvent{ev(3, 0, -1)}, likes(4, 2), []FunnelEvent{ev(3, 0, 1)})},
		{Name: "final dislike and clear", Items: 5, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1, 2), likes(2, 0, 1, 2), []FunnelEvent{ev(4, 0, 1), ev(4, 1, -1), ev(4, 0, 0)})},
		{Name: "final like at the cap after a clear", Items: 6, Cap1: 400, Cap4: 1, Events: cat(likes(1, 0, 1), likes(2, 0, 1), []FunnelEvent{ev(4, 0, 1), ev(4, 1, 1), ev(4, 0, 0), ev(4, 1, 1)})},
		{Name: "out of range events are skipped", Items: 3, Cap1: 400, Cap4: 20, Events: []FunnelEvent{ev(1, 5, 1), ev(5, 0, 1), ev(0, 0, 1), ev(1, 0, 2), ev(1, -1, 1), ev(1, 1, 1)}},
		{Name: "round 1 cap of 1", Items: 4, Cap1: 1, Cap4: 1, Events: cat(likes(1, 2, 0), likes(2, 2, 0), likes(4, 2))},
		{Name: "cap1 lowered below the likes keeps them", Items: 6, Cap1: 2, Cap4: 20, Events: likes(1, 0, 1, 2)},
		{Name: "whole funnel", Items: 10, Cap1: 6, Cap4: 2, Events: cat(likes(1, 0, 2, 3, 5, 7, 8, 9), []FunnelEvent{ev(1, 1, -1)}, likes(2, 0, 2, 3, 5, 7), []FunnelEvent{ev(2, 8, -1), ev(3, 2, -1), ev(3, 5, -1)}, likes(4, 3, 7, 0))},
		{Name: "super like in round 1 counts as a like", Items: 5, Cap1: 400, Cap4: 20, Events: []FunnelEvent{sup(1, 0), ev(1, 1, 1), sup(1, 2), ev(1, 2, -1)}},
		{Name: "a like on a like changes only the star", Items: 4, Cap1: 2, Cap4: 20, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 1, 1), sup(1, 0), sup(1, 1), ev(1, 1, 1), sup(1, 2)}},
		{Name: "super likes in every round", Items: 6, Cap1: 400, Cap4: 20, Events: cat(likes(1, 0, 1, 2, 3), []FunnelEvent{sup(2, 0), sup(2, 1)}, likes(2, 2, 3), []FunnelEvent{sup(3, 2), sup(3, 4), ev(3, 1, -1), sup(4, 0), sup(4, 1)})},
		{Name: "super like at the final cap is refused", Items: 6, Cap1: 400, Cap4: 1, Events: cat(likes(1, 0, 1), likes(2, 0, 1), []FunnelEvent{ev(4, 0, 1), sup(4, 1), sup(4, 0)})},
		{Name: "the over-cap trim drops the star", Items: 6, Cap1: 400, Cap4: 1, Events: cat(likes(1, 0, 1), likes(2, 0, 1), []FunnelEvent{sup(4, 0), ev(3, 0, -1), sup(4, 1), ev(3, 0, 1)})},
		{Name: "a star on a dislike is ignored", Items: 3, Cap1: 400, Cap4: 20, Events: []FunnelEvent{{R: 1, I: 0, V: -1, S: 1}, {R: 1, I: 1, V: 1, S: 2}}},
		{Name: "sets from setups with ungrouped", Items: 10, Cap1: 400, Cap4: 20, Setups: setups},
		{Name: "sets as chunks when asked", Items: 65, Cap1: 400, Cap4: 20, Setups: setups, Chunks: true},
		{Name: "sets as chunks without setups", Items: 31, Cap1: 400, Cap4: 20},
	}
}

func runFunnelVector(c funnelVector) funnelWant {
	d := &Doc{Items: make([]Item, c.Items), Setups: c.Setups, Funnel: &Funnel{Version: FunnelVersion, Cap1: c.Cap1, Cap4: c.Cap4, Round: 1, Reached: 1, Events: c.Events}}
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
	return funnelWant{Liked1: idx(st.Liked1), Good2: idx(st.Good2), Survives: idx(st.Survives), Picked: idx(st.Picked),
		Count1: st.Count1, Count2: st.Count2, Count3: st.Count3, Count4: st.Count4, Sets: FunnelSets(d, c.Chunks),
		Super: [4][]int{idx(st.Super[0]), idx(st.Super[1]), idx(st.Super[2]), idx(st.Super[3])}}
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
		if len(w.Picked) != len(picked) || w.Count1 != count1 {
			t.Fatalf("%s: picked %v count1 %d, want %v %d", name, w.Picked, w.Count1, picked, count1)
		}
		for i := range picked {
			if w.Picked[i] != picked[i] {
				t.Fatalf("%s: picked %v, want %v", name, w.Picked, picked)
			}
		}
	}
	check("round 1 cap refuses the extra like", nil, 3)
	check("cap frees up after an unlike", nil, 3)
	check("final cap", []int{0, 1}, 5)
	check("re-like in round 1 brings the pick back", []int{0, 1}, 2)
	check("coming back over the cap keeps the earliest", []int{0, 1}, 3)
	check("whole funnel", []int{3, 7}, 6)
	if w := want["round 2 nothing marked goes nowhere"]; w.Count1 != 3 || w.Count2 != 0 || w.Count3 != 0 {
		t.Fatalf("round 2 default: %+v", w)
	}
	if w := want["super likes in every round"]; !slices.Equal(w.Super[1], []int{0, 1}) || !slices.Equal(w.Super[2], []int{2}) || !slices.Equal(w.Super[3], []int{0}) || len(w.Super[0]) != 0 {
		t.Fatalf("super likes: %+v", w.Super)
	}
	if w := want["a like on a like changes only the star"]; w.Count1 != 2 || !slices.Equal(w.Super[0], []int{0}) {
		t.Fatalf("like on a like: %+v", w)
	}
	if w := want["the over-cap trim drops the star"]; !slices.Equal(w.Picked, []int{0}) || !slices.Equal(w.Super[3], []int{0}) {
		t.Fatalf("trim: %+v", w)
	}
	if w := want["round 3 cut"]; w.Count2 != 3 || w.Count3 != 2 {
		t.Fatalf("round 3 cut: %+v", w)
	}
	if s := want["sets from setups with ungrouped"].Sets; len(s) != 4 || s[2].Name != "Not grouped" || s[3].Name != "Setup 3" || s[3].Items[0] != 8 {
		t.Fatalf("sets: %+v", s)
	}
	if s := want["sets as chunks without setups"].Sets; len(s) != 2 || s[1].Name != "Photos 31–31" || s[1].Key != -1001 {
		t.Fatalf("chunks: %+v", s)
	}
}

func TestFunnelNormalize(t *testing.T) {
	d := &Doc{Target: 20, Items: make([]Item, 3), Funnel: &Funnel{Version: FunnelVersion, Round: 9, Seen1: 10, Visited2: []int{2, 2, 1}, Visited3: []int{4, 4}, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 7, 1), ev(5, 0, 1), ev(4, 0, 1)}}}
	d.Normalize()
	f := d.Funnel
	if f.Version != FunnelVersion || f.Cap1 != DefaultCap1(3) || f.Cap4 != 20 || f.Round != 5 || f.Reached != 5 || f.Seen1 != 2 || len(f.Events) != 2 || len(f.Visited2) != 2 || len(f.Visited3) != 1 {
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

func TestFunnelMigrateSplitSets(t *testing.T) {
	idx := func(b []bool) []int {
		out := []int{}
		for i, v := range b {
			if v {
				out = append(out, i)
			}
		}
		return out
	}
	eq := func(a, b []int) bool { return slices.Equal(a, b) }
	load := func(f *Funnel) (*Doc, FunnelState) {
		d := &Doc{Target: 20, Items: make([]Item, 6), Funnel: f}
		d.Normalize()
		return d, ReplayFunnel(d)
	}

	// In the old Sets round: its cuts become Flaws cuts, nothing is good enough yet, the round stays 2.
	d, st := load(&Funnel{Version: 2, Cap1: 4, Cap3: 20, Round: 2, Reached: 2, Visited2: []int{0}, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 1, 1), ev(1, 2, 1), ev(2, 1, -1)}})
	f := d.Funnel
	if f.Version != 3 || f.Round != 2 || f.Reached != 2 || f.Cap4 != 20 || f.Cap3 != 0 || len(f.Visited2) != 1 || len(f.Visited3) != 0 {
		t.Fatalf("in sets: %+v", f)
	}
	if len(f.Events) != 4 || f.Events[3].R != 3 || f.Events[3].V != -1 || st.Count1 != 3 || st.Count2 != 0 {
		t.Fatalf("in sets events %+v state %+v", f.Events, st)
	}

	// Past the old Sets round: everything that went on still goes on, picks stay, a later Round 1 like too.
	old := []FunnelEvent{ev(1, 0, 1), ev(1, 1, 1), ev(1, 2, 1), ev(1, 3, 1), ev(2, 1, -1), ev(3, 0, 1), {R: 1, I: 4, V: 1, B: 7}}
	d, st = load(&Funnel{Version: 2, Cap1: 6, Cap3: 20, Round: 3, Reached: 3, Events: slices.Clone(old)})
	f = d.Funnel
	if f.Round != 4 || f.Reached != 4 {
		t.Fatalf("past sets: %+v", f)
	}
	if !eq(idx(st.Liked1), []int{0, 1, 2, 3, 4}) || !eq(idx(st.Good2), []int{0, 1, 2, 3, 4}) || !eq(idx(st.Survives), []int{0, 2, 3, 4}) || !eq(idx(st.Picked), []int{0}) {
		t.Fatalf("past sets state %+v", st)
	}
	// One synthetic batch before the first non-Round-1 event; the later like's follow-up shares its batch.
	if e := f.Events[4]; e.R != 2 || e.V != 1 || e.I != 0 || e.B != 8 {
		t.Fatalf("synthetic batch %+v", f.Events)
	}
	if last := f.Events[len(f.Events)-1]; last.R != 2 || last.I != 4 || last.B != 7 {
		t.Fatalf("follow-up %+v", f.Events)
	}

	// On the old report: screen 4 → 5.
	d, _ = load(&Funnel{Version: 2, Cap1: 6, Round: 4, Reached: 4, Finished: 5, Events: []FunnelEvent{ev(1, 0, 1), ev(3, 0, 1)}})
	if d.Funnel.Round != 5 || d.Funnel.Reached != 5 {
		t.Fatalf("report: %+v", d.Funnel)
	}

	// Past the old Sets round without a vote there: the batch goes at the end.
	_, st = load(&Funnel{Version: 2, Cap1: 6, Round: 3, Reached: 3, Events: []FunnelEvent{ev(1, 0, 1), ev(1, 1, 1), ev(1, 1, 0)}})
	if !eq(idx(st.Survives), []int{0}) {
		t.Fatalf("no sets votes: %+v", st)
	}

	// Old out-of-range rounds are dropped, not promoted.
	d, _ = load(&Funnel{Version: 2, Cap1: 6, Round: 1, Reached: 1, Events: []FunnelEvent{ev(1, 0, 1), ev(4, 0, 1)}})
	if len(d.Funnel.Events) != 1 {
		t.Fatalf("old round 4: %+v", d.Funnel.Events)
	}

	// Version 3 loads unchanged (idempotent).
	before := slices.Clone(f.Events)
	d2 := &Doc{Target: 20, Items: make([]Item, 6), Funnel: f}
	d2.Normalize()
	if !slices.Equal(before, d2.Funnel.Events) || d2.Funnel.Round != 4 {
		t.Fatalf("v3 changed on load")
	}
}
