package picks

import (
	"strings"
	"testing"
)

func rankedDoc() Doc {
	d := NewDoc("Shoot", []string{"/p/a.jpg", "/p/b.jpg", "/p/c.jpg", "/p/d.jpg"}, 2)
	d.Rank = &Ranking{Version: RankVersion, Order: []int{3, 0, 1, 2}, Prior: []int{5000, 4000, 3000, 9000}, Answers: "bws", Ranked: []int{1, 3, 0}}
	return d
}

func TestRankingValidates(t *testing.T) {
	if err := rankedDoc().Validate(); err != nil {
		t.Fatalf("good ranking: %v", err)
	}
	cases := map[string]func(r *Ranking){
		"prior length":     func(r *Ranking) { r.Prior = r.Prior[:3] },
		"prior range":      func(r *Ranking) { r.Prior[0] = 10001 },
		"order repeats":    func(r *Ranking) { r.Order = []int{3, 3, 1, 2} },
		"order range":      func(r *Ranking) { r.Order = []int{4} },
		"ranked repeats":   func(r *Ranking) { r.Ranked = []int{1, 1} },
		"ranked not asked": func(r *Ranking) { r.Order = []int{3, 0}; r.Ranked = []int{1} },
		"answer letters":   func(r *Ranking) { r.Answers = "bwx" },
		"too many answers": func(r *Ranking) { r.Answers = strings.Repeat("b", MaxAnswers+1) },
		"exact range":      func(r *Ranking) { r.Exact = 5 },
	}
	for name, mut := range cases {
		d := rankedDoc()
		mut(d.Rank)
		if err := d.Validate(); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

func TestRankingNormalizes(t *testing.T) {
	d := NewDoc("Shoot", []string{"/p/a.jpg"}, 1)
	d.Rank = &Ranking{}
	d.Normalize()
	if d.Rank.Order == nil || d.Rank.Prior == nil || d.Rank.Ranked == nil {
		t.Fatalf("nil slices: %+v", d.Rank)
	}
}

func TestPickedInOrderFollowsTheRanking(t *testing.T) {
	d := rankedDoc()
	for _, i := range []int{0, 2, 3} {
		d.Items[i].State = StatePicked
	}
	// Ranked: 1 (not picked), 3, 0; 2 isn't ranked yet and comes last.
	got := d.PickedInOrder()
	want := []int{3, 0, 2}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for k := range want {
		if got[k] != want[k] {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
	if !strings.HasPrefix(listText(d), "d.jpg\na.jpg\nc.jpg") {
		t.Fatalf("list not best first:\n%s", listText(d))
	}
	d.Rank = nil
	if got := d.PickedInOrder(); got[0] != 0 || got[2] != 3 {
		t.Fatalf("without a ranking: %v", got)
	}
}
