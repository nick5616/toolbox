package picks

import (
	"context"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"toolbox/core"
	"toolbox/modules/picks/fixture"
)

// shootSession writes n small fixture photos and makes a session over them.
func shootSession(t *testing.T, m *Module, n, target int) (string, []fixture.Photo) {
	t.Helper()
	photos, err := fixture.Write(t.TempDir(), fixture.Spec{N: n, Sets: 3, Seed: 7, LongSide: 90})
	if err != nil {
		t.Fatal(err)
	}
	paths := make([]string, len(photos))
	for i, p := range photos {
		paths[i] = p.Path
	}
	info, err := m.create(context.Background(), "Shoot", paths, target, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	return info.ID, photos
}

func setFunnel(t *testing.T, m *Module, id string, f *Funnel) {
	t.Helper()
	if _, _, err := m.update(context.Background(), id, func(d *Doc) error { d.Funnel = f; return nil }); err != nil {
		t.Fatal(err)
	}
}

func TestFillSizes(t *testing.T) {
	m := newTestModule(t, Deps{})
	sv := svc(m)
	id, photos := shootSession(t, m, 24, 5)
	if d := loadDoc(t, m, id); d.Items[0].W != 0 {
		t.Fatalf("sizes should start unknown: %+v", d.Items[0])
	}
	rotated := -1
	for i, p := range photos {
		if p.Orient != 1 {
			rotated = i
			break
		}
	}
	if rotated < 0 {
		t.Fatal("the fixture has no rotated photo")
	}
	// A missing file keeps 0 and doesn't fail.
	if _, _, err := m.update(context.Background(), id, func(d *Doc) error {
		d.Items[1].Path = filepath.Join(filepath.Dir(d.Items[1].Path), "gone.jpg")
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	d, err := sv.FillSizes(id)
	if err != nil {
		t.Fatal(err)
	}
	for i, p := range photos {
		it := d.Items[i]
		if i == 1 {
			if it.W != 0 || it.H != 0 {
				t.Errorf("missing file got a size: %+v", it)
			}
			continue
		}
		if it.W != p.W || it.H != p.H {
			t.Errorf("item %d (orient %d): %dx%d want %dx%d", i, p.Orient, it.W, it.H, p.W, p.H)
		}
	}
	if saved := loadDoc(t, m, id); saved.Items[rotated].W != photos[rotated].W || saved.Items[rotated].H != photos[rotated].H {
		t.Fatalf("not saved: %+v", saved.Items[rotated])
	}
	// Known sizes are left alone.
	if _, _, err := m.update(context.Background(), id, func(d *Doc) error { d.Items[0].W, d.Items[0].H = 5, 7; return nil }); err != nil {
		t.Fatal(err)
	}
	if d, err := sv.FillSizes(id); err != nil || d.Items[0].W != 5 || d.Items[0].H != 7 {
		t.Fatalf("known size changed: %+v %v", d.Items[0], err)
	}
	if _, err := sv.FillSizes("nope"); err == nil {
		t.Fatal("unknown session accepted")
	}
}

func TestFinishRounds(t *testing.T) {
	m := newTestModule(t, Deps{})
	sv := svc(m)
	id, _ := shootSession(t, m, 12, 3)

	if _, err := sv.FinishRounds(id); !isValidation(err) {
		t.Fatalf("no funnel: %v", err)
	}
	e := &evs{}
	for i := range 8 {
		e.add(1, i, 1, int64(i))
	}
	setFunnel(t, m, id, funnelOf(e))
	if _, err := sv.FinishRounds(id); !isValidation(err) {
		t.Fatalf("no picks: %v", err)
	}
	if d := loadDoc(t, m, id); d.Funnel.Finished != 0 || d.Funnel.Round == 5 {
		t.Fatalf("a refusal changed the funnel: %+v", d.Funnel)
	}

	// All 8 good enough; final likes 5, 2, 7; 2 liked twice (latest like decides); 6 was cut in round 3.
	for i := range 8 {
		e.add(2, i, 1, 10)
	}
	e.add(3, 6, -1, 20)
	e.add(4, 2, 1, 30)
	e.add(4, 5, 1, 31)
	e.add(4, 6, 1, 32) // not a survivor: ignored
	e.add(4, 2, 0, 33)
	e.add(4, 7, 1, 34)
	e.add(4, 2, 1, 35)
	setFunnel(t, m, id, funnelOf(e))
	// Earlier picks: 0 stays a leftover from the pair rounds, 5 is already picked. Order has a custom base.
	if _, _, err := m.update(context.Background(), id, func(d *Doc) error {
		d.Items[0].State, d.Items[5].State, d.Items[9].State = StatePicked, StatePicked, StateRejected
		d.Order = []int{11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	before := time.Now().UnixMilli()
	d, err := sv.FinishRounds(id)
	if err != nil {
		t.Fatal(err)
	}
	for i, it := range d.Items {
		want := StateNone
		switch i {
		case 2, 5, 7:
			want = StatePicked
		case 9:
			want = StateRejected
		}
		if it.State != want {
			t.Errorf("item %d: %s want %s", i, it.State, want)
		}
	}
	// Picks in the order of their latest like: 5 (31), 7 (34), 2 (35); the rest keep their order.
	if want := []int{5, 7, 2, 11, 10, 9, 8, 6, 4, 3, 1, 0}; !slices.Equal(d.Order, want) {
		t.Fatalf("order %v want %v", d.Order, want)
	}
	if got := d.PickedInOrder(); !slices.Equal(got, []int{5, 7, 2}) {
		t.Fatalf("picked in order %v", got)
	}
	if d.Funnel.Round != 5 || d.Funnel.Reached != 5 || d.Funnel.Finished < before {
		t.Fatalf("funnel: %+v", d.Funnel)
	}
	if saved := loadDoc(t, m, id); !slices.Equal(saved.Order, d.Order) || saved.Funnel.Finished != d.Funnel.Finished {
		t.Fatal("not saved")
	}
	if r, err := sv.RoundsReport(id); err != nil || !r.Finished || r.Picked != 3 {
		t.Fatalf("report after finish: %+v %v", r, err)
	}

	// With no custom order the rest keeps shooting order.
	id2, _ := shootSession(t, m, 6, 2)
	e2 := &evs{}
	e2.add(1, 4, 1, 1)
	e2.add(1, 1, 1, 2)
	e2.add(2, 4, 1, 2)
	e2.add(4, 4, 1, 3)
	setFunnel(t, m, id2, funnelOf(e2))
	d2, err := sv.FinishRounds(id2)
	if err != nil || !slices.Equal(d2.Order, []int{4, 0, 1, 2, 3, 5}) {
		t.Fatalf("default order: %v %v", d2.Order, err)
	}
}

func TestReportMethods(t *testing.T) {
	m := newTestModule(t, Deps{})
	sv := svc(m)
	id, _ := shootSession(t, m, 12, 3)
	r, err := sv.RoundsReport(id)
	if err != nil || !r.Chunks || len(r.Sets) != 1 || r.Liked1 != 0 {
		t.Fatalf("nil funnel report: %+v %v", r, err)
	}
	md, err := sv.ReportMarkdown(id)
	if err != nil || !strings.HasPrefix(md, "# Rounds report: Shoot\n") {
		t.Fatalf("markdown: %q %v", md, err)
	}
	if _, err := sv.RoundsReport("nope"); err == nil {
		t.Fatal("unknown session accepted")
	}
	if _, err := sv.ReportMarkdown("nope"); err == nil {
		t.Fatal("unknown session accepted")
	}
}

func isValidation(err error) bool {
	var ae *core.AppError
	return errors.As(err, &ae) && ae.Code == core.CodeValidation
}

// gatedThumbs makes the warmer's thumbnail builder count calls per size and
// hold every 384 px build until the gate opens.
func gatedThumbs(m *Module) (calls map[int]*atomic.Int32, gate chan struct{}) {
	calls = map[int]*atomic.Int32{384: new(atomic.Int32), 640: new(atomic.Int32)}
	gate = make(chan struct{})
	warmerFor(m).thumb = func(p string, d int) (string, error) {
		calls[d].Add(1)
		if d == 384 {
			<-gate
		}
		return "", nil
	}
	return calls, gate
}

func TestWarmThumbsNewerCallCancelsOlder(t *testing.T) {
	m := newTestModule(t, Deps{})
	sv := svc(m)
	id, _ := shootSession(t, m, 12, 3)
	calls, gate := gatedThumbs(m)
	order := make([]int, 0, 400)
	for k := range 400 {
		order = append(order, k%12)
	}

	// The call returns at once even though builds block.
	started := time.Now()
	doneA, err := sv.warmThumbs(id, 384, order)
	if err != nil || time.Since(started) > time.Second {
		t.Fatalf("first call: %v after %v", err, time.Since(started))
	}
	for calls[384].Load() == 0 {
		time.Sleep(time.Millisecond)
	}
	doneB, err := sv.warmThumbs(id, 640, order)
	if err != nil {
		t.Fatal(err)
	}
	close(gate)
	for name, ch := range map[string]<-chan struct{}{"older": doneA, "newer": doneB} {
		select {
		case <-ch:
		case <-time.After(10 * time.Second):
			t.Fatalf("the %s warm-up never stopped", name)
		}
	}
	if a := calls[384].Load(); a >= 400 {
		t.Fatalf("the older warm-up wasn't cancelled: %d builds", a)
	}
	if b := calls[640].Load(); b != 400 {
		t.Fatalf("the newer warm-up built %d of 400", b)
	}
	w := warmerFor(m)
	w.mu.Lock()
	left := len(w.cancel)
	w.mu.Unlock()
	if left != 0 {
		t.Fatalf("%d warm-ups still registered", left)
	}
}

func TestWarmThumbsSkipsBadIndexesAndErrors(t *testing.T) {
	m := newTestModule(t, Deps{})
	sv := svc(m)
	id, _ := shootSession(t, m, 4, 2)
	var got atomic.Int32
	warmerFor(m).thumb = func(p string, d int) (string, error) {
		got.Add(1)
		return "", core.Errorf(core.CodeInternal, "boom")
	}
	done, err := sv.warmThumbs(id, 640, []int{0, -1, 3, 99, 2})
	if err != nil {
		t.Fatal(err)
	}
	<-done
	if got.Load() != 3 {
		t.Fatalf("built %d, want 3 (bad indexes skipped, errors ignored)", got.Load())
	}
	if err := sv.WarmThumbs("nope", 640, []int{0}); err == nil {
		t.Fatal("unknown session accepted")
	}
	if err := sv.WarmThumbs(id, 640, nil); err != nil {
		t.Fatal(err)
	}
}
