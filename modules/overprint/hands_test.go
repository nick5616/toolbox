package overprint

import (
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
)

func of(p Print, source string) (out []arrange.Block) {
	for _, x := range p.Blocks {
		if x.Source == source {
			x.Moves, x.Gain, x.Bloom, x.Effects = nil, nil, nil, nil
			out = append(out, x)
		}
	}
	return out
}

func TestPresenceComesBackExactlyAndNeverLosesHers(t *testing.T) {
	doc, look, p := composed(t)
	src := p.Blocks[0].Source
	mine := arrange.Block{ID: p.ID + "-h1", Source: src, Bar: p.Bars, Bars: 4}
	doc.Prints[0].Blocks = append(doc.Prints[0].Blocks, mine)
	doc.Prints[0].Bars = p.Bars + 4
	set := func(d Document, v float64) (Document, []arrange.Block) {
		got, err := presenceIdea(d, p.ID, src, v, look)
		if err != nil {
			t.Fatal(err)
		}
		return got.Doc, of(got.Doc.Prints[0], src)
	}
	has := func(list []arrange.Block) bool {
		return slices.ContainsFunc(list, func(x arrange.Block) bool { return x.ID == mine.ID && x.Bar == mine.Bar })
	}
	d, low := set(doc, 0.3)
	d, high := set(d, 0.8)
	d, again := set(d, 0.3)
	if len(high) <= len(low) || !reflect.DeepEqual(low, again) {
		t.Errorf("0.3 → 0.8 → 0.3: %d, %d, %d blocks", len(low), len(high), len(again))
	}
	d, none := set(d, 0)
	_, back := set(d, 0.3)
	if len(none) != 0 || !has(low) || !has(back) || !reflect.DeepEqual(low, back) {
		t.Errorf("hers: at 0 %d blocks, back %v", len(none), has(back))
	}
	// the whole print fuller and back to how it was made
	full, err := densityIdea(doc, p.ID, 1, look)
	if err != nil {
		t.Fatal(err)
	}
	same, _ := densityIdea(full.Doc, p.ID, 0, look)
	if len(full.Doc.Prints[0].Blocks) <= len(doc.Prints[0].Blocks) {
		t.Error("density added nothing")
	}
	if got, want := len(same.Doc.Prints[0].Blocks), len(doc.Prints[0].Blocks); got != want {
		t.Errorf("density 0: %d blocks, was %d", got, want)
	}
}

func TestMixingInRemovesNothingUnlessSheSaysInstead(t *testing.T) {
	doc, look, p := composed(t)
	var voices []string
	for _, g := range doc.Groups {
		for _, tr := range g.Tracks {
			if isVoice(tr.Role) {
				voices = append(voices, tr.ID)
			}
		}
	}
	a, b := voices[0], voices[1]
	took, err := takeOut(doc, p.ID, a, 0, 0, look)
	if err != nil {
		t.Fatal(err)
	}
	got, err := mixIn(took.Doc, p.ID, MixAsk{Source: a, How: "top", From: 8, Bars: 16}, look)
	if err != nil {
		t.Fatal(err)
	}
	q := got.Doc.Prints[0]
	if len(of(q, a)) == 0 || !reflect.DeepEqual(of(q, b), of(took.Doc.Prints[0], b)) {
		t.Error("on top changed the other voice")
	}
	duet, err := mixIn(took.Doc, p.ID, MixAsk{Source: a, How: "share", With: []string{b}, From: 8, Bars: 16}, look)
	if err != nil {
		t.Fatal(err)
	}
	for _, x := range of(duet.Doc.Prints[0], a) {
		for _, y := range of(duet.Doc.Prints[0], b) {
			if x.Bar >= 8 && x.Bar < 24 && shared(y, x.Bar, x.Bar+x.Bars) > 1 {
				t.Errorf("both voices at once at bar %.1f", x.Bar)
			}
		}
	}
}

func TestEightAndMoreSongsMakeAFullLongSet(t *testing.T) {
	songs := map[string]float64{}
	for i, name := range []string{"Ace", "Bee", "Cat", "Dog", "Elk", "Fox", "Gnu", "Hen", "Ibis", "Jay", "Kit", "Lark"} {
		songs[name] = 116 + float64(i)
	}
	doc, look := sheetOf(t, songs)
	if len(doc.Groups) != 12 || doc.Groups[9].Ink == doc.Groups[1].Ink {
		t.Fatal("twelve songs need twelve inks")
	}
	p, err := FirstPrint(doc, look, 3)
	if err != nil {
		t.Fatal(err)
	}
	doc.Prints = []Print{p}
	got, err := extend(doc, p.ID, 30, 1, look)
	if err != nil {
		t.Fatal(err)
	}
	q := got.Doc.Prints[0]
	if min := q.Bars * 4 / q.BPM; min < 29 || min > 31 {
		t.Errorf("%.1f minutes", min)
	}
	heard := map[string]bool{}
	for _, x := range q.Blocks {
		heard[x.Source] = true
	}
	if len(heard) != 48 {
		t.Errorf("%d of 48 stems used", len(heard))
	}
	// a track set to never stays away from what is added
	gone := doc.Groups[4].Tracks[1].ID
	never, err := presenceIdea(doc, p.ID, gone, 0, look)
	if err != nil {
		t.Fatal(err)
	}
	long, err := extend(never.Doc, p.ID, 20, 1, look)
	if err != nil || len(of(long.Doc.Prints[0], gone)) != 0 {
		t.Errorf("a track at 0 came back: %v", err)
	}
	more, err := moreOf(got.Doc, p.ID, doc.Groups[4].ID, 2, look)
	if err != nil {
		t.Fatal(err)
	}
	if more.Doc.Prints[0].Bars != q.Bars+32 || len(more.Doc.Prints[0].Blocks) <= len(q.Blocks) {
		t.Errorf("more of a song: %s", more.Said)
	}
}

func TestATracksChainIsOnItsLaneAndTheBedKnowsHowLoudItIs(t *testing.T) {
	doc, look, p := composed(t)
	src := p.Blocks[0].Source
	p.Mix = []LaneMix{{Source: src, Effects: []LaneEffect{{ID: "e1", Device: "echo", Params: map[string]float64{"mix": 0.3}}, {ID: "e2", Device: "reverb", Off: true}}}}
	built := BuildScore(doc, p, look)
	res, err := render.Build(withChains(render.Input{Score: built.Score, Tracks: built.Tracks}, p))
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for i, l := range res.Plan.Lanes {
		if res.Lanes[i].Source != src {
			continue
		}
		n++
		k := len(l.Inserts)
		if k < 2 || l.Inserts[k-2].ID != "e1" || l.Inserts[k-1].ID != "e2" || !l.Inserts[k-1].Off {
			t.Errorf("chain: %+v", l.Inserts)
		}
	}
	louds := loud(p, res.Plan, res.Lanes)
	if n == 0 || len(louds) == 0 || louds[0].Step != quietStep {
		t.Fatalf("lanes %d, loud %d", n, len(louds))
	}
}

func TestUnsplitSongsNeverPlayOverEachOther(t *testing.T) {
	dir := t.TempDir()
	cache := map[string]*arrange.Track{}
	var paths []string
	for _, name := range []string{"One", "Two", "Three"} {
		p := filepath.Join(dir, name+".wav")
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		paths, cache[p] = append(paths, p), heard(120, arrange.RoleFullMix)
	}
	doc, _, _ := AddFiles(NewDocument(), paths, func(string) string { return "" })
	look := func(p string) *arrange.Track { return cache[p] }
	doc, _ = SyncGroups(doc, look)
	p, err := FirstPrint(doc, look, 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, x := range p.Blocks {
		for _, y := range p.Blocks {
			if x.Source != y.Source && shared(y, x.Bar, x.Bar+x.Bars) > 1 {
				t.Fatalf("two whole songs at once at bar %.0f", x.Bar)
			}
		}
	}
}
