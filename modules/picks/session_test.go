package picks

import (
	"context"
	"testing"

	"toolbox/core"
)

func svc(m *Module) *Service { return &Service{m: m} }

func TestSaveMergesBothWays(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 2, 2, 2)
	id := analyzeDoc(t, m, "Shoot", s.paths, 3)
	sv := svc(m)
	stored := loadDoc(t, m, id)

	// The UI's copy was loaded before the analysis: no groups, no quality.
	stale := NewDoc("Shoot", s.paths, 3)
	stale.Items[0].State, stale.Items[0].Stars, stale.Items[0].Note = StatePicked, 5, "hero"
	stale.Items[4].State = StateRejected
	stale.Items[2].Rot = -90 // turned left once: stored as 270
	stale.Done = true
	if _, err := sv.Save(id, stale); err != nil {
		t.Fatal(err)
	}
	got := loadDoc(t, m, id)
	if got.Items[0].State != StatePicked || got.Items[0].Stars != 5 || got.Items[0].Note != "hero" || got.Items[4].State != StateRejected || got.Items[2].Rot != 270 || !got.Done {
		t.Fatalf("the user's fields were lost: %+v", got.Items[0])
	}
	if got.Analyzed != stored.Analyzed || len(got.Setups) != len(stored.Setups) || got.Items[0].Focus != stored.Items[0].Focus ||
		got.Items[5].Setup != stored.Items[5].Setup || got.Items[0].W != 320 {
		t.Fatalf("stale save overwrote the analysis: %+v", got.Items[0])
	}

	// A save carrying a newer analysis wins.
	newer := loadDoc(t, m, id)
	newer.Analyzed += 10
	newer.Items[1].Focus = 0.777
	newer.Setups = []Group{{ID: 0, Name: "Setup 1", Items: []int{0, 1, 2, 3, 4, 5, 6, 7}}}
	newer.Bursts = []Group{{ID: 0, Items: []int{0, 1, 2, 3, 4, 5, 6, 7}}}
	for i := range newer.Items {
		newer.Items[i].Setup, newer.Items[i].Burst = 0, 0
	}
	if _, err := sv.Save(id, newer); err != nil {
		t.Fatal(err)
	}
	got = loadDoc(t, m, id)
	if got.Items[1].Focus != 0.777 || len(got.Setups) != 1 || got.Analyzed != newer.Analyzed {
		t.Fatalf("newer analysis not kept: %+v", got.Setups)
	}
}

func TestSaveMatchesByPathWhenItemsMoved(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 2, 1, 3)
	id := analyzeDoc(t, m, "Shoot", s.paths, 2)
	stored := loadDoc(t, m, id)
	// The UI reversed the order and dropped one picture; its analysis is stale.
	doc := NewDoc("Shoot", nil, 2)
	for i := len(s.paths) - 1; i >= 1; i-- {
		doc.Items = append(doc.Items, NewDoc("", []string{s.paths[i]}, 1).Items[0])
	}
	if _, err := svc(m).Save(id, doc); err != nil {
		t.Fatal(err)
	}
	got := loadDoc(t, m, id)
	if err := got.Validate(); err != nil {
		t.Fatal(err)
	}
	for _, it := range got.Items {
		var want Item
		for _, o := range stored.Items {
			if o.Path == it.Path {
				want = o
			}
		}
		if it.Focus != want.Focus {
			t.Fatalf("focus of %s not matched by path", it.Camera)
		}
	}
	if len(got.Setups) != 2 || got.Items[0].Setup != got.Items[1].Setup && got.Items[0].Setup == got.Items[5].Setup {
		t.Fatalf("setups %v", got.Setups)
	}
}

func TestSaveValidates(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 1, 1, 2)
	id := analyzeDoc(t, m, "Shoot", s.paths, 1)
	bad := NewDoc("Shoot", s.paths, 0)
	if _, err := svc(m).Save(id, bad); core.AsAppError(err) == nil {
		t.Fatalf("target 0 accepted: %v", err)
	}
	bad = NewDoc("  ", s.paths, 2)
	if _, err := svc(m).Save(id, bad); err == nil {
		t.Fatal("empty name accepted")
	}
	if _, err := svc(m).Rename(id, "Wedding"); err != nil {
		t.Fatal(err)
	}
	if loadDoc(t, m, id).Name != "Wedding" {
		t.Fatal("rename")
	}
	infos, _ := svc(m).Sessions()
	if len(infos) != 1 || infos[0].Name != "Wedding" {
		t.Fatalf("%+v", infos)
	}
}

func TestSuggestSpreadsAcrossSetups(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 4, 3, 3)
	id := analyzeDoc(t, m, "Shoot", s.paths, 4)
	sv := svc(m)
	// Equal quality everywhere (a few stars apart would sway it): spreading is what decides.
	if _, _, err := m.update(context.Background(), id, func(d *Doc) error {
		for i := range d.Items {
			d.Items[i].Focus, d.Items[i].Exposure = 0.5+0.001*float64(i%3), 1
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	d, err := sv.Suggest(id)
	if err != nil {
		t.Fatal(err)
	}
	sug := []int{}
	for i, it := range d.Items {
		if it.State == StateSuggested {
			sug = append(sug, i)
		}
	}
	if len(sug) != 4 {
		t.Fatalf("suggested %d, want 4", len(sug))
	}
	setups, bursts := map[int]bool{}, map[int]bool{}
	for _, i := range sug {
		setups[d.Items[i].Setup], bursts[d.Items[i].Burst] = true, true
	}
	if len(setups) != 4 || len(bursts) != 4 {
		t.Fatalf("suggestions bunch up: setups %v bursts %v", setups, bursts)
	}

	// A bigger target: never more than Target, never touches decided pictures.
	d.Target = 7
	d.Items[0].State = StatePicked
	d.Items[1].State = StateRejected
	d.Items[2].State = StateNotThis
	if _, err := sv.Save(id, d); err != nil {
		t.Fatal(err)
	}
	d, err = sv.Suggest(id)
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for i, it := range d.Items {
		if it.State == StateSuggested {
			n++
		}
		_ = i
	}
	if n != 6 || d.Items[0].State != StatePicked || d.Items[1].State != StateRejected || d.Items[2].State != StateNotThis {
		t.Fatalf("suggested %d (want 6 = 7 minus 1 picked), states %v %v %v", n, d.Items[0].State, d.Items[1].State, d.Items[2].State)
	}

	// Already at target: nothing suggested, old suggestions cleared.
	d.Target = 1
	if _, err := sv.Save(id, d); err != nil {
		t.Fatal(err)
	}
	d, _ = sv.Suggest(id)
	for _, it := range d.Items {
		if it.State == StateSuggested {
			t.Fatal("suggestion left over target")
		}
	}
}

func TestSuggestPrefersSharpAndStarred(t *testing.T) {
	d := NewDoc("x", []string{"a", "b", "c", "d"}, 2)
	for i := range d.Items {
		d.Items[i].Focus, d.Items[i].Exposure, d.Items[i].Burst, d.Items[i].Setup = 0.5, 1, 0, 0
	}
	d.Bursts = []Group{{Items: []int{0, 1, 2, 3}}}
	d.Setups = []Group{{Name: "Setup 1", Items: []int{0, 1, 2, 3}}}
	d.Items[2].Focus = 0.9
	d.Items[1].Stars = 5
	suggest(&d)
	// one burst: the best one first, then (pool empty) the next tier
	if d.Items[2].State != StateSuggested || d.Items[1].State != StateSuggested || d.Items[0].State != StateNone {
		t.Fatalf("%v %v %v %v", d.Items[0].State, d.Items[1].State, d.Items[2].State, d.Items[3].State)
	}
}

func pickedDoc(n, target int) Doc {
	paths := make([]string, n)
	for i := range paths {
		paths[i] = "DSC" + string(rune('0'+i/10)) + string(rune('0'+i%10)) + ".jpg"
	}
	d := NewDoc("n", paths, target)
	for i := range d.Items {
		d.Items[i].State = StatePicked
		d.Items[i].Setup, d.Items[i].Burst = i/6, i/3
	}
	for s := 0; s < (n+5)/6; s++ {
		g := Group{ID: s, Name: "Setup"}
		for i := s * 6; i < min(n, s*6+6); i++ {
			g.Items = append(g.Items, i)
		}
		d.Setups = append(d.Setups, g)
	}
	for b := 0; b < (n+2)/3; b++ {
		g := Group{ID: b}
		for i := b * 3; i < min(n, b*3+3); i++ {
			g.Items = append(g.Items, i)
		}
		d.Bursts = append(d.Bursts, g)
	}
	return d
}

func TestNarrowReachesTargetInExactRounds(t *testing.T) {
	d := pickedDoc(12, 5)
	rounds := 0
	for {
		a, b, ok := NextPair(d)
		if !ok {
			break
		}
		if rounds == 0 && d.Items[a].Burst != d.Items[b].Burst {
			t.Fatalf("first pair %d/%d isn't from one burst", a, b)
		}
		if a == b || d.Items[a].State != StatePicked || d.Items[b].State != StatePicked {
			t.Fatalf("bad pair %d %d", a, b)
		}
		if err := ApplyRound(&d, a, b, a); err != nil {
			t.Fatal(err)
		}
		rounds++
	}
	if rounds != 7 || len(d.Picked()) != 5 || len(d.Rounds) != 7 {
		t.Fatalf("rounds %d picked %d", rounds, len(d.Picked()))
	}
	if err := d.Validate(); err != nil {
		t.Fatal(err)
	}
	// Undo walks back.
	for k := 0; k < 7; k++ {
		if !UndoRound(&d) {
			t.Fatalf("undo %d", k)
		}
	}
	if UndoRound(&d) || len(d.Picked()) != 12 {
		t.Fatalf("after undo: picked %d", len(d.Picked()))
	}
}

func TestNarrowTiersAndErrors(t *testing.T) {
	d := pickedDoc(12, 11)
	// Only items 0 and 11 share nothing; make a same-setup pair (7,9) and a same-burst pair (3,4) among picks.
	for i := range d.Items {
		d.Items[i].State = StateNone
	}
	for _, i := range []int{0, 7, 9, 11} {
		d.Items[i].State = StatePicked
	}
	d.Target = 3
	a, b, ok := NextPair(d)
	if !ok || a != 9 || b != 11 {
		t.Fatalf("same-burst pair expected 9,11; got %d,%d %v", a, b, ok)
	}
	d.Items[11].State = StateNone
	d.Target = 2
	if a, b, ok = NextPair(d); !ok || a != 7 || b != 9 {
		t.Fatalf("same-setup pair expected 7,9; got %d,%d %v", a, b, ok)
	}
	d.Items[11].State = StatePicked
	d.Target = 3
	if err := ApplyRound(&d, 0, 1, 0); err == nil {
		t.Fatal("unpicked item accepted")
	}
	if err := ApplyRound(&d, 7, 9, 0); err == nil {
		t.Fatal("outsider winner accepted")
	}
	d.Target = 4
	if _, _, ok := NextPair(d); ok {
		t.Fatal("pair asked at target")
	}
}

func TestChooseAndUndoThroughService(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 1, 2, 3)
	id := analyzeDoc(t, m, "Shoot", s.paths, 2)
	sv := svc(m)
	d := loadDoc(t, m, id)
	for i := range d.Items {
		d.Items[i].State = StatePicked
	}
	if _, err := sv.Save(id, d); err != nil {
		t.Fatal(err)
	}
	p, err := sv.NextPair(id)
	if err != nil || !p.OK || p.Picked != 6 || p.Target != 2 {
		t.Fatalf("%+v %v", p, err)
	}
	d, err = sv.Choose(id, p.A, p.B, p.B)
	if err != nil || d.Items[p.A].State != StateNotThis || len(d.Rounds) != 1 {
		t.Fatalf("%v %+v", err, d.Rounds)
	}
	d, err = sv.Undo(id)
	if err != nil || d.Items[p.A].State != StatePicked || len(d.Rounds) != 0 {
		t.Fatalf("%v", err)
	}
	if _, err := sv.Undo(id); err == nil {
		t.Fatal("undo with nothing")
	}
}
