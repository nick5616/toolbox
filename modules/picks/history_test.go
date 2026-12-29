package picks

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"toolbox/core"
)

func histDoc(items int) Doc {
	paths := make([]string, items)
	for i := range paths {
		paths[i] = fmt.Sprintf("p%03d.jpg", i)
	}
	return NewDoc("S", paths, 3)
}

func withEvents(d Doc, n int) Doc {
	f := &Funnel{Version: FunnelVersion, Started: 100, Round: 1}
	for i := 0; i < n; i++ {
		f.Events = append(f.Events, FunnelEvent{R: 1, I: i % len(d.Items), V: 1})
	}
	d.Funnel = f
	return d
}

func TestDocLoses(t *testing.T) {
	base := histDoc(40)
	states := func(n int, st PickState) Doc {
		d := histDoc(40)
		for i := 0; i < n; i++ {
			d.Items[i].State = st
		}
		return d
	}
	elim := func(entries int, started int64) *Elimination {
		e := &Elimination{Started: started}
		for i := 0; i < entries; i++ {
			e.Entries = append(e.Entries, ElimEntry{Kind: ElimHeatKind})
		}
		return e
	}
	rank := func(n int) *Ranking { return &Ranking{Answers: strings.Repeat("b", n)} }
	with := func(d Doc, f func(*Doc)) Doc { f(&d); return d }

	tests := []struct {
		name     string
		old, new Doc
		want     bool
	}{
		{"same", base, base, false},
		{"funnel gone", withEvents(base, 5), base, true},
		{"funnel empty gone", with(base, func(d *Doc) { d.Funnel = &Funnel{} }), base, false},
		{"lose 9 events", withEvents(base, 30), withEvents(base, 21), false},
		{"lose 10 events", withEvents(base, 30), withEvents(base, 20), true},
		{"gain events", withEvents(base, 20), withEvents(base, 30), false},
		{"funnel restarted", withEvents(base, 5), with(withEvents(base, 5), func(d *Doc) { d.Funnel.Started = 200 }), true},
		{"elim gone", with(base, func(d *Doc) { d.Elim = elim(2, 1) }), base, true},
		{"elim empty gone", with(base, func(d *Doc) { d.Elim = elim(0, 1) }), base, false},
		{"elim replaced", with(base, func(d *Doc) { d.Elim = elim(2, 1) }), with(base, func(d *Doc) { d.Elim = elim(2, 2) }), true},
		{"elim -2", with(base, func(d *Doc) { d.Elim = elim(5, 1) }), with(base, func(d *Doc) { d.Elim = elim(3, 1) }), false},
		{"elim -3", with(base, func(d *Doc) { d.Elim = elim(5, 1) }), with(base, func(d *Doc) { d.Elim = elim(2, 1) }), true},
		{"rank gone", with(base, func(d *Doc) { d.Rank = rank(3) }), base, true},
		{"rank -19", with(base, func(d *Doc) { d.Rank = rank(40) }), with(base, func(d *Doc) { d.Rank = rank(21) }), false},
		{"rank -20", with(base, func(d *Doc) { d.Rank = rank(40) }), with(base, func(d *Doc) { d.Rank = rank(20) }), true},
		{"19 pictures cleared", states(19, StatePicked), base, false},
		{"20 pictures cleared", states(20, StateRejected), base, true},
		{"20 not-this cleared", states(20, StateNotThis), base, true},
		{"20 changed to rejected", states(20, StatePicked), states(20, StateRejected), false},
		{"20 suggested cleared", states(20, StateSuggested), base, false},
	}
	for _, tc := range tests {
		if got := docLoses(tc.old, tc.new); got != tc.want {
			t.Errorf("%s: got %v", tc.name, got)
		}
	}
	if loses("not json", "{}") || loses("{}", "nope") {
		t.Error("undecodable documents are never judged")
	}
}

func histModule(t *testing.T) (*Module, *time.Time) {
	t.Helper()
	m := newTestModule(t, Deps{})
	now := time.Date(2026, 12, 28, 9, 0, 0, 0, time.UTC)
	m.docs.Now = func() time.Time { return now }
	return m, &now
}

func TestSaveKeepsLossesAndRefusedSaves(t *testing.T) {
	ctx := context.Background()
	m, now := histModule(t)
	sv := svc(m)
	d := withEvents(histDoc(30), 40)
	info, err := m.docs.Create(ctx, d.Name, d)
	if err != nil {
		t.Fatal(err)
	}
	*now = now.Add(time.Hour)
	// Undo of 15 votes: one before-loss version holding all 40.
	less := withEvents(histDoc(30), 25)
	if _, err := sv.Save(info.ID, less); err != nil {
		t.Fatal(err)
	}
	vs, err := sv.Versions(info.ID)
	if err != nil || len(vs) != 1 || vs[0].Reason != "before-loss" || vs[0].Summary.Votes != 40 {
		t.Fatalf("%+v %v", vs, err)
	}

	// A refused save keeps the document and says so.
	*now = now.Add(time.Second)
	bad := withEvents(histDoc(30), 25)
	bad.Name = " "
	_, err = sv.Save(info.ID, bad)
	ae := core.AsAppError(err)
	if ae == nil || ae.Code != core.CodeValidation || !strings.Contains(ae.Hint, "Your work is kept") || ae.Fields["name"] == "" {
		t.Fatalf("%+v", err)
	}
	vs, _ = sv.Versions(info.ID)
	if len(vs) != 2 || vs[0].Reason != "rescue" || vs[0].Summary.Votes != 25 {
		t.Fatalf("%+v", vs)
	}

	// Restore the 40-vote version: the current one is kept first.
	var loss string
	for _, v := range vs {
		if v.Reason == "before-loss" {
			loss = v.ID
		}
	}
	*now = now.Add(time.Second)
	got, err := sv.RestoreVersion(info.ID, loss)
	if err != nil || got.Funnel == nil || len(got.Funnel.Events) != 40 {
		t.Fatalf("%+v %v", got, err)
	}
	vs, _ = sv.Versions(info.ID)
	if vs[0].Reason != "before-restore" || vs[0].Summary.Votes != 25 {
		t.Fatalf("%+v", vs)
	}

	// Delete, then bring it back from history.
	*now = now.Add(time.Second)
	if err := sv.Delete(info.ID); err != nil {
		t.Fatal(err)
	}
	vs, _ = sv.Versions(info.ID)
	if vs[0].Reason != "before-delete" {
		t.Fatalf("%+v", vs)
	}
	got, err = sv.RestoreVersion(info.ID, vs[0].ID)
	if err != nil || len(got.Funnel.Events) != 40 {
		t.Fatalf("%+v %v", got, err)
	}
	if _, err := sv.RestoreVersion(info.ID, "../x"); err == nil {
		t.Fatal("bad version id accepted")
	}
}

func TestSummarizeDoc(t *testing.T) {
	d := histDoc(10)
	d.Items[0].State, d.Items[1].State = StatePicked, StateRejected
	d.Elim = &Elimination{Entries: []ElimEntry{{Kind: ElimHeatKind}, {Kind: ElimToMerge}, {Kind: ElimHeatKind}}, Done: 5}
	d.Rank = &Ranking{Ranked: []int{1, 2, 3}}
	s := summarizeDoc(d)
	if s.ElimHeats != 2 || !s.ElimDone || s.Ranked != 3 || s.PickedStates != 1 || s.Rejected != 1 || s.Round != 0 {
		t.Fatalf("%+v", s)
	}
}
