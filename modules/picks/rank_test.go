package picks

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func rankedDoc() Doc {
	d := NewDoc("Shoot", []string{"/p/a.jpg", "/p/b.jpg", "/p/c.jpg", "/p/d.jpg"}, 2)
	d.Rank = &Ranking{Version: RankVersion, Order: []int{3, 0, 1, 2}, Prior: []int{5000, 4000, 3000, 9000}, Answers: "bws",
		Groups: [][]int{{3, 0}, {1, 2}}, InGroup: [][]int{{0, 3}, {1}}, Ranked: []int{1, 3, 0}, Known: [][]int{}}
	return d
}

func TestRankingValidates(t *testing.T) {
	if err := rankedDoc().Validate(); err != nil {
		t.Fatalf("good ranking: %v", err)
	}
	rounds := rankedDoc()
	rounds.Rank.Answers, rounds.Rank.Pool = "bw<201>s<3021>", 4
	if err := rounds.Validate(); err != nil {
		t.Fatalf("rounds: %v", err)
	}
	v1 := rankedDoc()
	v1.Rank.Version, v1.Rank.Groups, v1.Rank.InGroup = 1, nil, nil
	if err := v1.Validate(); err != nil {
		t.Fatalf("version 1 ranking: %v", err)
	}
	cases := map[string]func(d *Doc){
		"prior length":   func(d *Doc) { d.Rank.Prior = d.Rank.Prior[:3] },
		"prior range":    func(d *Doc) { d.Rank.Prior[0] = 10001 },
		"order repeats":  func(d *Doc) { d.Rank.Order = []int{3, 3, 1, 2} },
		"order range":    func(d *Doc) { d.Rank.Order = []int{4} },
		"ranked repeats": func(d *Doc) { d.Rank.Ranked = []int{1, 1} },
		"ranked not asked": func(d *Doc) {
			d.Rank.Order = []int{3, 0}
			d.Rank.Groups = [][]int{{3, 0}}
			d.Rank.InGroup = nil
			d.Rank.Ranked = []int{1}
		},
		"answer letters":       func(d *Doc) { d.Rank.Answers = "bwx" },
		"round not closed":     func(d *Doc) { d.Rank.Answers = "b<102" },
		"round repeats":        func(d *Doc) { d.Rank.Answers = "<110>" },
		"round digit range":    func(d *Doc) { d.Rank.Answers = "<03>" },
		"round of one":         func(d *Doc) { d.Rank.Answers = "<0>" },
		"pool range":           func(d *Doc) { d.Rank.Pool = MaxPool + 1 },
		"pool of one":          func(d *Doc) { d.Rank.Pool = 1 },
		"switch to missing":    func(d *Doc) { d.Rank.Answers = "b@2;" },
		"too many answers":     func(d *Doc) { d.Rank.Answers = strings.Repeat("b", MaxAnswers+1) },
		"exact range":          func(d *Doc) { d.Rank.Exact = 5 },
		"groups miss one":      func(d *Doc) { d.Rank.Groups = [][]int{{3, 0}, {1}}; d.Rank.InGroup = [][]int{{0, 3}, {1}} },
		"groups repeat":        func(d *Doc) { d.Rank.Groups = [][]int{{3, 0}, {1, 3}} },
		"in-group of another":  func(d *Doc) { d.Rank.InGroup = [][]int{{0, 1}, {}} },
		"more in-group lists":  func(d *Doc) { d.Rank.InGroup = [][]int{{0}, {1}, {}} },
		"known too short":      func(d *Doc) { d.Known = [][]int{{1}} },
		"known out of range":   func(d *Doc) { d.Known = [][]int{{1, 7}} },
		"known repeats":        func(d *Doc) { d.Known = [][]int{{1, 2, 1}} },
		"rank's known missing": func(d *Doc) { d.Rank.Known = [][]int{{0, 9}} },
	}
	for name, mut := range cases {
		d := rankedDoc()
		mut(&d)
		if err := d.Validate(); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

func TestAnswersOK(t *testing.T) {
	big := "0123456789abcdefghijklmn" // 24 cards
	if len(big) != MaxPool {
		t.Fatalf("MaxPool is %d", MaxPool)
	}
	good := []string{
		"", "bws", "<10>", "<201>s", "b<3021>w", "<" + big + ">", "<a9876543210b>", "<d0123456789abc>", "@0;", "@12;b", "@1234;", "b@3;<10>w@0;",
	}
	for _, a := range good {
		if !answersOK(a) {
			t.Errorf("%q: rejected", a)
		}
	}
	bad := []string{
		"x", "<", "<0>", "<03>", "<110>", "<a0>", "<0123456789abcdefghijklmno>", "<A0>", "<0 1>", "<0123456789abcdefghijklmnop>",
		"@;", "@12345;", "@1", "@a;", "@-1;", "@1 ;", "<10", "b<1>0>",
	}
	for _, a := range bad {
		if answersOK(a) {
			t.Errorf("%q: accepted", a)
		}
	}
}

func TestRankingNormalizes(t *testing.T) {
	d := NewDoc("Shoot", []string{"/p/a.jpg"}, 1)
	d.Rank = &Ranking{InGroup: [][]int{nil}}
	d.Normalize()
	if d.Rank.Order == nil || d.Rank.Prior == nil || d.Rank.Ranked == nil || d.Rank.Groups == nil || d.Rank.Known == nil || d.Rank.InGroup[0] == nil {
		t.Fatalf("nil slices: %+v", d.Rank)
	}
}

func TestPickedInOrderFollowsTheRanking(t *testing.T) {
	d := rankedDoc()
	for _, i := range []int{0, 2, 3} {
		d.Items[i].State = StatePicked
	}
	// Across setups: 1 (not picked), 3, 0; 2 is ranked only in its setup (after them).
	d.Rank.Ranked = []int{1, 3}
	d.Rank.InGroup = [][]int{{0, 3}, {2, 1}}
	got := d.PickedInOrder()
	if want := []int{3, 0, 2}; !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	if !strings.HasPrefix(listText(d), "d.jpg\na.jpg\nc.jpg") {
		t.Fatalf("list not best first:\n%s", listText(d))
	}
	// Only setups ranked: setup by setup, best first; unranked pictures last.
	d.Rank.Ranked = []int{}
	d.Rank.InGroup = [][]int{{3}, {}}
	if got, want := d.PickedInOrder(), []int{3, 0, 2}; !reflect.DeepEqual(got, want) {
		t.Fatalf("setups only: got %v, want %v", got, want)
	}
	d.Rank = nil
	if got := d.PickedInOrder(); got[0] != 0 || got[2] != 3 {
		t.Fatalf("without a ranking: %v", got)
	}
}

func TestRankingChains(t *testing.T) {
	r := Ranking{Version: 2, Exact: 2, Ranked: []int{4, 0, 5}, InGroup: [][]int{{0, 1, 2, 3}, {4, 5}, {6}}}
	want := [][]int{{4, 0, 5}, {0, 1}, {1, 2}, {1, 3}, {4, 5}}
	if got := r.Chains(); !reflect.DeepEqual(got, want) {
		t.Fatalf("v2 chains: got %v, want %v", got, want)
	}
	v1 := Ranking{Version: 1, Exact: 2, Ranked: []int{3, 1, 0}}
	if got, want := v1.Chains(), [][]int{{3, 1}, {1, 0}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("v1 chains: got %v, want %v", got, want)
	}
	all := Ranking{Version: 1, Ranked: []int{3, 1, 0}}
	if got, want := all.Chains(), [][]int{{3, 1, 0}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("v1 exact chains: got %v, want %v", got, want)
	}
}

// writeFrames writes small JPEGs named DSC0xxxx.jpg into dir.
func writeFrames(t *testing.T, dir string, nums ...int) []string {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	src := writeShoot(t, t.TempDir(), 1, 1, 1).paths[0]
	b, err := os.ReadFile(src)
	if err != nil {
		t.Fatal(err)
	}
	out := []string{}
	for _, n := range nums {
		p := filepath.Join(dir, fmt.Sprintf("DSC%05d.jpg", n))
		if err := os.WriteFile(p, b, 0o644); err != nil {
			t.Fatal(err)
		}
		out = append(out, p)
	}
	return out
}

func TestNewSessionCarriesEarlierRankings(t *testing.T) {
	ctx := context.Background()
	m := newTestModule(t, Deps{})
	root := t.TempDir()
	first := writeFrames(t, filepath.Join(root, "run1"), 1, 2, 3, 4, 5)
	info, err := m.create(ctx, "First", first, 2, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if d := loadDoc(t, m, info.ID); len(d.Known) != 0 {
		t.Fatalf("nothing to carry yet: %v", d.Known)
	}
	// The first session ranked setup {0,1,2} as 2 > 0 > 1 and {3,4} as 4 > 3, then 2 > 4 > 0 across them.
	_, _, err = m.update(ctx, info.ID, func(d *Doc) error {
		d.Rank = &Ranking{Version: 2, Order: []int{0, 1, 2, 3, 4}, Prior: make([]int, 5), Groups: [][]int{{0, 1, 2}, {3, 4}},
			InGroup: [][]int{{2, 0, 1}, {4, 3}}, Ranked: []int{2, 4, 0}, Known: [][]int{}}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	// Same files in another order, plus a new one: orders map onto the new indexes.
	again := append([]string{first[4], filepath.Join(root, "new.jpg")}, first[:4]...)
	writeFrames(t, root) // dir exists
	if b, err := os.ReadFile(first[0]); err == nil {
		_ = os.WriteFile(again[1], b, 0o644)
	}
	info2, err := m.create(ctx, "Second", again, 2, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	d2 := loadDoc(t, m, info2.ID)
	// old index → new index: 0→2, 1→3, 2→4, 3→5, 4→0.
	want := [][]int{{4, 0, 2}, {4, 2, 3}, {0, 5}}
	if !reflect.DeepEqual(d2.Known, want) {
		t.Fatalf("known: got %v, want %v", d2.Known, want)
	}

	// The same frames split again into another folder match by frame name.
	rerun := writeFrames(t, filepath.Join(root, "run2"), 3, 2, 1)
	info3, err := m.create(ctx, "Third", rerun, 2, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	// Frames: DSC00003 → 0, DSC00002 → 1, DSC00001 → 2. Settled: 3 > 1 > 2 (old 2 > 0 > 1).
	d3 := loadDoc(t, m, info3.ID)
	if len(d3.Known) == 0 || !reflect.DeepEqual(d3.Known[0], []int{0, 2}) {
		t.Fatalf("frame-name carry: %v", d3.Known)
	}
	found := false
	for _, c := range d3.Known {
		if reflect.DeepEqual(c, []int{0, 2, 1}) {
			found = true
		}
	}
	if !found {
		t.Fatalf("frame-name carry misses the setup's order: %v", d3.Known)
	}

	// Another shoot that reuses one frame number among many new ones doesn't take it.
	other := writeFrames(t, filepath.Join(root, "other"), 1, 90, 91, 92, 93, 94)
	info4, err := m.create(ctx, "Other", other, 2, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if d4 := loadDoc(t, m, info4.ID); len(d4.Known) != 0 {
		t.Fatalf("a different shoot carried %v", d4.Known)
	}
}
