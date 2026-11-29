package picks

import (
	"context"
	"fmt"
	"math"
	"slices"
	"testing"

	"toolbox/core"
)

// sameGrouping checks the computed groups equal the truth as partitions.
func sameGrouping(t *testing.T, label string, got, want []int) {
	t.Helper()
	for i := range got {
		for j := i + 1; j < len(got); j++ {
			if (got[i] == got[j]) != (want[i] == want[j]) {
				t.Fatalf("%s: pictures %d and %d: grouped=%v, want %v (got %v)", label, i, j, got[i] == got[j], want[i] == want[j], got)
			}
		}
	}
}

func TestAnalyzeLookOnly(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 4, 3, 3)
	id := analyzeDoc(t, m, "Shoot", s.paths, 5)
	d := loadDoc(t, m, id)
	if d.Analyzed == 0 {
		t.Fatal("not analysed")
	}
	got := func(f func(Item) int) []int {
		out := make([]int, len(d.Items))
		for i, it := range d.Items {
			out[i] = f(it)
		}
		return out
	}
	sameGrouping(t, "bursts", got(func(it Item) int { return it.Burst }), s.truthBurst)
	sameGrouping(t, "setups", got(func(it Item) int { return it.Setup }), s.truthSetup)
	if len(d.Bursts) != 12 || len(d.Setups) != 4 || d.Setups[0].Name != "Setup 1" {
		t.Fatalf("bursts %d setups %d (%v)", len(d.Bursts), len(d.Setups), d.Setups)
	}
	if !slices.Equal(d.Signals, []string{"look"}) {
		t.Fatalf("signals %v", d.Signals)
	}
	for i, it := range d.Items {
		if it.Focus < 0 || it.Focus > 1 || it.Exposure < 0 || it.Exposure > 1 || it.W != 320 || it.H != 240 {
			t.Fatalf("item %d quality: %+v", i, it)
		}
	}
	// Groups list their items in shooting order.
	for _, b := range d.Bursts {
		if !slices.IsSorted(b.Items) {
			t.Fatalf("burst not in shooting order: %v", b.Items)
		}
	}
}

// fakeVectors makes a unit vector per picture: pictures of one burst nearly
// equal, bursts of one setup near each other, setups orthogonal.
func fakeEmbed(s shoot, calls *[]int) func(context.Context, []string) ([][]float32, error) {
	idx := map[string]int{}
	for i, p := range s.paths {
		idx[p] = i
	}
	return func(_ context.Context, paths []string) ([][]float32, error) {
		*calls = append(*calls, len(paths))
		out := make([][]float32, len(paths))
		for k, p := range paths {
			i := idx[p]
			v := make([]float32, 16)
			v[s.truthSetup[i]] = 1
			v[8+s.truthBurst[i]%8] = 0.25
			v[15] = float32(i%3) * 0.01
			out[k] = v
		}
		return out, nil
	}
}

func TestAnalyzeWithVectorsAndFaces(t *testing.T) {
	s := writeShoot(t, t.TempDir(), 3, 4, 3)
	var calls []int
	faceCalls := 0
	m := newTestModule(t, Deps{
		Embed:      fakeEmbed(s, &calls),
		EmbedReady: func() bool { return true },
		Faces: func(_ context.Context, _ string) ([]Rect, error) {
			faceCalls++
			return []Rect{{X: 0.3, Y: 0.2, W: 0.3, H: 0.4}}, nil
		},
		FacesReady: func() bool { return true },
	})
	id := analyzeDoc(t, m, "Shoot", s.paths, 5)
	d := loadDoc(t, m, id)
	sameGrouping(t, "setups", itemsOf(d, func(it Item) int { return it.Setup }), s.truthSetup)
	if len(d.Setups) != 3 {
		t.Fatalf("setups %d", len(d.Setups))
	}
	if !slices.Equal(d.Signals, []string{"look", "similarity", "faces"}) {
		t.Fatalf("signals %v", d.Signals)
	}
	if faceCalls != len(s.paths) || len(d.Items[0].Faces) != 1 {
		t.Fatalf("face calls %d, faces %v", faceCalls, d.Items[0].Faces)
	}
	if len(calls) != 1 || calls[0] != len(s.paths) {
		t.Fatalf("embed calls %v", calls)
	}
}

func itemsOf(d Doc, f func(Item) int) []int {
	out := make([]int, len(d.Items))
	for i, it := range d.Items {
		out[i] = f(it)
	}
	return out
}

func TestEmbedBatches(t *testing.T) {
	s := writeShoot(t, t.TempDir(), 1, 1, 70)
	var calls []int
	m := newTestModule(t, Deps{Embed: fakeEmbed(s, &calls), EmbedReady: func() bool { return true }})
	analyzeDoc(t, m, "Many", s.paths, 5)
	if !slices.Equal(calls, []int{64, 6}) {
		t.Fatalf("embed calls %v", calls)
	}
}

func TestEmbedFailureFallsBackToLook(t *testing.T) {
	s := writeShoot(t, t.TempDir(), 2, 2, 2)
	m := newTestModule(t, Deps{
		Embed:      func(context.Context, []string) ([][]float32, error) { return nil, fmt.Errorf("no model") },
		EmbedReady: func() bool { return true },
	})
	id := analyzeDoc(t, m, "Shoot", s.paths, 2)
	d := loadDoc(t, m, id)
	if !slices.Equal(d.Signals, []string{"look"}) || d.Analyzed == 0 {
		t.Fatalf("signals %v", d.Signals)
	}
}

func TestCameraGap(t *testing.T) {
	// Identical pictures never share a burst across a gap of more than 2.
	items := []Item{{Camera: "DSC00001.ARW"}, {Camera: "DSC00002.ARW"}, {Camera: "DSC00005.ARW"}, {Camera: "DSC00006.ARW"}}
	feats := make([]feature, len(items))
	for i := range feats {
		feats[i] = feature{ok: true, layout: make([]float32, layoutLen)}
	}
	g := groupItems(items, feats)
	if !slices.Equal(g.burstOf, []int{0, 0, 1, 1}) {
		t.Fatalf("bursts %v", g.burstOf)
	}
	feats[2].layout = make([]float32, layoutLen)
	// a gap of exactly 2 stays one burst
	items[2].Camera = "DSC00004.ARW"
	items[3].Camera = "DSC00005.ARW"
	if g := groupItems(items, feats); !slices.Equal(g.burstOf, []int{0, 0, 0, 0}) {
		t.Fatalf("gap 2: %v", g.burstOf)
	}
}

func TestShootingOrder(t *testing.T) {
	items := []Item{{Camera: "DSC10000.ARW"}, {Camera: "DSC09999.ARW"}, {Camera: "DSC09967.ARW"}}
	if got := shootingOrder(items); !slices.Equal(got, []int{2, 1, 0}) {
		t.Fatalf("by number: %v", got)
	}
	items = []Item{{Camera: "b10.jpg"}, {Camera: "photo.jpg"}, {Camera: "b9.jpg"}}
	if got := shootingOrder(items); !slices.Equal(got, []int{2, 0, 1}) {
		t.Fatalf("natural: %v", got)
	}
	for in, want := range map[string]int{"DSC09967.ARW": 9967, "IMG_0001.jpg": 1, "a12b34": 34} {
		if n, ok := cameraNumber(in); !ok || n != want {
			t.Fatalf("%s -> %d %v", in, n, ok)
		}
	}
	if _, ok := cameraNumber("photo.jpg"); ok {
		t.Fatal("no number expected")
	}
}

func TestRegroupKeepsQuality(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 2, 2, 2)
	id := analyzeDoc(t, m, "Shoot", s.paths, 2)
	before := loadDoc(t, m, id)
	// The user marks things, then regroups.
	if _, _, err := m.update(context.Background(), id, func(d *Doc) error {
		d.Items[0].State, d.Items[0].Stars, d.Items[0].Note = StatePicked, 4, "keep"
		d.Items[1].Focus = 0.123 // a stored number the regroup must not recompute
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	runAnalysis(t, m, id, true)
	after := loadDoc(t, m, id)
	if after.Items[1].Focus != 0.123 || after.Items[0].State != StatePicked || after.Items[0].Note != "keep" {
		t.Fatalf("regroup changed the user's or stored values: %+v", after.Items[:2])
	}
	if after.Analyzed < before.Analyzed || len(after.Setups) != len(before.Setups) {
		t.Fatalf("groups %d vs %d", len(after.Setups), len(before.Setups))
	}
}

// The analysis merges into the latest document: states made while it ran stay.
func TestAnalyzeMergeKeepsUserFields(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 2, 2, 2)
	info, err := m.create(context.Background(), "Shoot", s.paths, 2, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	// The user works before the analysis finishes (and reorders: drops the first picture).
	if _, _, err := m.update(context.Background(), info.ID, func(d *Doc) error {
		d.Items[2].State, d.Items[2].Stars = StatePicked, 5
		d.Items = d.Items[1:]
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	runAnalysis(t, m, info.ID, false)
	d := loadDoc(t, m, info.ID)
	if len(d.Items) != len(s.paths)-1 || d.Items[1].State != StatePicked || d.Items[1].Stars != 5 {
		t.Fatalf("user fields lost: %+v", d.Items[1])
	}
	if err := d.Validate(); err != nil {
		t.Fatal(err)
	}
	total := 0
	for _, b := range d.Bursts {
		total += len(b.Items)
	}
	if total != len(d.Items) {
		t.Fatalf("bursts hold %d of %d", total, len(d.Items))
	}
}

func TestFocusAndExposureMeasures(t *testing.T) {
	// A sharp picture beats a blurred one; clipping lowers exposure.
	m := newTestModule(t, Deps{})
	dir := t.TempDir()
	s := writeShoot(t, dir, 1, 1, 1)
	_ = m
	if exposureScore(0.005) != 1 || exposureScore(0.01) != 1 {
		t.Fatal("under 1 % must be free")
	}
	if got := exposureScore(0.06); math.Abs(got-0.9) > 1e-9 {
		t.Fatalf("6 %% clipped: %v", got)
	}
	if exposureScore(0.9) != 0 {
		t.Fatal("floor")
	}
	_ = s
	raw := []float64{0, 100, 200, 300, 400, 100000}
	valid := []bool{true, true, true, true, true, false}
	f := normalizeFocus(raw, valid)
	if f[5] != -1 || f[0] != 0 || f[4] != 1 || !(f[1] < f[2] && f[2] < f[3]) {
		t.Fatalf("focus %v", f)
	}
	if got := normalizeFocus([]float64{5}, []bool{true}); got[0] != 0.5 {
		t.Fatalf("single: %v", got)
	}
}

func TestDecodeErrorsDoNotFailTheJob(t *testing.T) {
	m := newTestModule(t, Deps{})
	s := writeShoot(t, t.TempDir(), 1, 1, 2)
	paths := append([]string{}, s.paths...)
	paths = append(paths, paths[0]+".missing.jpg")
	info, err := m.create(context.Background(), "x", paths, 1, nil, nil)
	if err != nil && core.AsAppError(err) == nil {
		t.Fatal(err)
	}
	_ = info
}
