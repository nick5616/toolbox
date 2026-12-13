package picks

import (
	"encoding/csv"
	"fmt"
	"slices"
	"strings"
	"testing"
)

// repDoc is a doc of n items (camera DSC01001.ARW, …) split into setups of
// the given sizes; the rest is ungrouped. Analyzed is set when sizes is not nil.
func repDoc(n int, sizes ...int) *Doc {
	d := &Doc{Name: "Shoot", Target: 20, Items: make([]Item, n), Setups: []Group{}, Bursts: []Group{}}
	for i := range d.Items {
		d.Items[i] = Item{Path: fmt.Sprintf("C:/x/IMG_%04d.jpg", i), Camera: fmt.Sprintf("DSC%05d.ARW", 1001+i), Setup: -1, Burst: -1}
	}
	at := 0
	for g, sz := range sizes {
		items := []int{}
		for k := 0; k < sz && at < n; k++ {
			items = append(items, at)
			d.Items[at].Setup = g
			at++
		}
		d.Setups = append(d.Setups, Group{ID: g, Name: fmt.Sprintf("Setup %d", g+1), Items: items})
	}
	if len(sizes) > 0 {
		d.Analyzed = 1
	}
	return d
}

type evs struct{ list []FunnelEvent }

func (e *evs) add(r, i, v int, t int64) { e.list = append(e.list, FunnelEvent{R: r, I: i, V: v, T: t}) }

func funnelOf(e *evs) *Funnel {
	return &Funnel{Version: FunnelVersion, Cap1: 1000, Cap4: 1000, Round: 1, Reached: 1, Events: e.list}
}

// votes likes the first liked[s] items of each set in round 1, marks them all
// good enough in round 2, cuts all but the first went[s] of those in round 3
// and likes the first picks[s] in the final.
func votes(d *Doc, liked, went, picks []int) {
	e := &evs{}
	t := int64(0)
	var sets [][]int
	for _, g := range d.Setups {
		sets = append(sets, g.Items)
	}
	for s, items := range sets {
		for k := 0; k < liked[s]; k++ {
			t += 1000
			e.add(1, items[k], 1, t)
		}
	}
	for s, items := range sets {
		for k := 0; k < liked[s]; k++ {
			e.add(2, items[k], 1, t)
		}
	}
	for s, items := range sets {
		for k := went[s]; k < liked[s]; k++ {
			t += 1000
			e.add(3, items[k], -1, t)
		}
	}
	for s, items := range sets {
		for k := 0; k < picks[s]; k++ {
			t += 1000
			e.add(4, items[k], 1, t)
		}
	}
	d.Funnel = funnelOf(e)
}

func hasFinding(r FunnelReport, sub string) bool {
	return slices.ContainsFunc(r.Findings, func(f string) bool { return strings.Contains(f, sub) })
}

func TestBuildReportNumbers(t *testing.T) {
	d := repDoc(10, 4, 3, 2) // item 9 is not grouped
	e := &evs{}
	for _, i := range []int{0, 1, 2, 4, 5, 9} {
		e.add(1, i, 1, 1000)
	}
	e.add(1, 3, -1, 2000)
	for _, i := range []int{0, 1, 2, 4, 5, 9} {
		e.add(2, i, 1, 2500)
	}
	e.add(3, 1, -1, 3000) // cut in round 3
	e.add(4, 2, 1, 4000)
	e.add(4, 0, 1, 5000)
	d.Funnel = funnelOf(e)
	d.Funnel.Cap1 = 400

	r := BuildReport(d)
	if r.Total != 10 || r.Liked1 != 6 || r.Good != 6 || r.Survived != 5 || r.Cut != 1 || r.Picked != 2 || r.Target != 20 || r.Cap1 != 400 || r.Finished || r.Chunks {
		t.Fatalf("totals: %+v", r)
	}
	if len(r.Sets) != 4 || r.Sets[3].Name != "Not grouped" || r.Sets[3].Key != -1 {
		t.Fatalf("sets: %+v", r.Sets)
	}
	s0 := r.Sets[0]
	if s0.Size != 4 || s0.Liked != 3 || s0.Good != 3 || s0.Survived != 2 || s0.Picked != 2 || s0.LikeRate != 0.75 || s0.Score != 2*9+2*3+3*2+3 {
		t.Fatalf("set 0: %+v", s0)
	}
	if !slices.Equal(s0.Thumbs, []int{0, 2, 1}) { // picks, then ... item 1 was cut: good enough only
		t.Fatalf("thumbs: %v", s0.Thumbs)
	}
	if s0.First != "DSC01001.ARW" || s0.Last != "DSC01004.ARW" {
		t.Fatalf("first/last: %s %s", s0.First, s0.Last)
	}
	if r.Sets[3].First != "DSC01010.ARW" || r.Sets[3].Last != "DSC01010.ARW" || r.Sets[3].Liked != 1 || r.Sets[3].Survived != 1 {
		t.Fatalf("ungrouped: %+v", r.Sets[3])
	}
	// Scores: set0 33, set1 (liked 4,5 → 2, good 2, went 2) = 12, ungrouped 6.
	if want := []int{0, 1, 3, 2}; !slices.Equal(r.Ranked, want) {
		t.Fatalf("ranked %v want %v (%+v)", r.Ranked, want, r.Sets)
	}
}

func TestBuildReportThumbsAreSixAtMost(t *testing.T) {
	d := repDoc(12, 12)
	votes(d, []int{12}, []int{10}, []int{3})
	r := BuildReport(d)
	if want := []int{0, 1, 2, 3, 4, 5}; !slices.Equal(r.Sets[0].Thumbs, want) {
		t.Fatalf("thumbs %v", r.Sets[0].Thumbs)
	}
	// Picks first, then survivors, then liked.
	d = repDoc(12, 12)
	e := &evs{}
	for i := range 12 {
		e.add(1, i, 1, 1)
	}
	for i := range 12 {
		e.add(2, i, 1, 2)
	}
	e.add(3, 0, -1, 2)
	e.add(3, 1, -1, 2)
	e.add(4, 9, 1, 3)
	d.Funnel = funnelOf(e)
	if got := BuildReport(d).Sets[0].Thumbs; !slices.Equal(got, []int{9, 2, 3, 4, 5, 6}) {
		t.Fatalf("thumbs %v", got)
	}
}

func TestBuildReportChunksAndNilFunnel(t *testing.T) {
	d := repDoc(65) // no setups
	r := BuildReport(d)
	if !r.Chunks || len(r.Sets) != 3 || r.Sets[2].Size != 5 || r.Sets[0].Key != -1000 || r.Sets[0].Name != "Photos 1–30" {
		t.Fatalf("chunks: %+v", r.Sets)
	}
	if r.Liked1 != 0 || r.Picked != 0 || r.Cap1 != 0 || r.Finished || r.ActiveMs != 0 || len(r.Findings) != 0 || len(r.Ranked) != 3 {
		t.Fatalf("nil funnel: %+v", r)
	}
	if r.Sets[0].Thumbs == nil || r.Findings == nil {
		t.Fatalf("slices must not be nil")
	}
	// Setups exist but the analysis never finished: chunks.
	d = repDoc(40, 20, 20)
	d.Analyzed = 0
	if r := BuildReport(d); !r.Chunks || len(r.Sets) != 2 || r.Sets[0].Size != 30 {
		t.Fatalf("unanalysed: %+v", r.Sets)
	}
	// Analysed with setups: not chunks.
	d.Analyzed = 5
	if r := BuildReport(d); r.Chunks || r.Sets[0].Size != 20 {
		t.Fatalf("setups: %+v", r.Sets)
	}
	// Empty doc.
	if r := BuildReport(repDoc(0)); len(r.Sets) != 0 || r.Findings == nil {
		t.Fatalf("empty: %+v", r)
	}
}

func TestCameraFallsBackToFileName(t *testing.T) {
	d := repDoc(2, 2)
	d.Items[0].Camera = ""
	if r := BuildReport(d); r.Sets[0].First != "IMG_0000.jpg" {
		t.Fatalf("first %q", r.Sets[0].First)
	}
}

func TestTimings(t *testing.T) {
	d := repDoc(10, 10)
	e := &evs{}
	// Round 1: gaps 1000, 3000, 500000 (excluded from the median, capped for active).
	e.add(1, 0, 1, 0)
	e.add(1, 1, 1, 1000)
	e.add(1, 2, 1, 4000)
	e.add(1, 3, 1, 504000)
	// Round 2 events sit between; they count for active time only.
	e.add(2, 0, -1, 504500)
	// The final: gaps 2000 and 6000 → median 4000 (even count: mean).
	e.add(4, 1, 1, 510000)
	e.add(4, 2, 1, 512000)
	e.add(4, 3, 1, 518000)
	e.add(4, 3, 0, 517000) // a backwards clock counts as 0
	d.Funnel = funnelOf(e)
	r := BuildReport(d)
	// Active: 1000+3000+120000+500+5500+2000+6000+0 = 138000.
	if r.ActiveMs != 138000 {
		t.Fatalf("active %d", r.ActiveMs)
	}
	// Round 1 gaps: 1000, 3000 (500000 dropped) → mean of both = 2000.
	if r.Round1MedianMs != 2000 {
		t.Fatalf("round 1 median %d", r.Round1MedianMs)
	}
	// Final gaps: 2000, 6000, 0 → median 2000.
	if r.FinalMedianMs != 2000 {
		t.Fatalf("final median %d", r.FinalMedianMs)
	}

	// Fewer than two events of a round: 0.
	d.Funnel = funnelOf(&evs{list: []FunnelEvent{{R: 1, I: 0, V: 1, T: 5}, {R: 4, I: 0, V: 1, T: 9}}})
	if r := BuildReport(d); r.Round1MedianMs != 0 || r.FinalMedianMs != 0 || r.ActiveMs != 4 {
		t.Fatalf("single events: %+v", r)
	}
	// Odd count picks the middle gap.
	d.Funnel = funnelOf(&evs{list: []FunnelEvent{{R: 1, I: 0, V: 1, T: 0}, {R: 1, I: 1, V: 1, T: 1000}, {R: 1, I: 2, V: 1, T: 5000}, {R: 1, I: 3, V: 1, T: 5500}}})
	if r := BuildReport(d); r.Round1MedianMs != 1000 {
		t.Fatalf("odd median %d", r.Round1MedianMs)
	}
}

func TestFindingFavourite(t *testing.T) {
	d := repDoc(20, 10, 10)
	votes(d, []int{6, 2}, []int{4, 1}, []int{3, 0})
	r := BuildReport(d)
	if len(r.Findings) == 0 || r.Findings[0] != "Setup 1 is your favourite: 3 of your 3 picks, and you liked 6 of its 10." {
		t.Fatalf("findings: %q", r.Findings)
	}
	// Likes but no picks yet.
	votes(d, []int{6, 2}, []int{6, 2}, []int{0, 0})
	if r := BuildReport(d); r.Findings[0] != "Setup 1 is your favourite: you liked 6 of its 10." {
		t.Fatalf("findings: %q", r.Findings)
	}
	// Absent without likes.
	d.Funnel = funnelOf(&evs{})
	if r := BuildReport(d); hasFinding(r, "favourite") {
		t.Fatalf("no likes: %q", r.Findings)
	}
}

func TestFindingConcentration(t *testing.T) {
	d := repDoc(40, 5, 5, 5, 5, 5, 5, 5, 5)
	votes(d, []int{3, 3, 3, 0, 0, 0, 0, 0}, []int{3, 3, 3, 0, 0, 0, 0, 0}, []int{3, 2, 1, 0, 0, 0, 0, 0})
	r := BuildReport(d)
	if !hasFinding(r, "6 of your 6 picks come from 3 sets (Setup 1, Setup 2 and Setup 3).") {
		t.Fatalf("present: %q", r.Findings)
	}
	// Spread over eight sets: the top 3 hold 3 of 8.
	votes(d, []int{2, 2, 2, 2, 2, 2, 2, 2}, []int{2, 2, 2, 2, 2, 2, 2, 2}, []int{1, 1, 1, 1, 1, 1, 1, 1})
	if r := BuildReport(d); hasFinding(r, "come from") {
		t.Fatalf("absent: %q", r.Findings)
	}
	// Fewer than 4 picks: absent even though one set holds all.
	votes(d, []int{3, 0, 0, 0, 0, 0, 0, 0}, []int{3, 0, 0, 0, 0, 0, 0, 0}, []int{3, 0, 0, 0, 0, 0, 0, 0})
	if r := BuildReport(d); hasFinding(r, "come from") {
		t.Fatalf("3 picks: %q", r.Findings)
	}
}

func TestFindingLovedButLeftOut(t *testing.T) {
	// Overall like rate: 16 / 50 = 32 %. Set 2 is 80 % with no picks.
	d := repDoc(50, 10, 10, 10, 10, 10)
	votes(d, []int{2, 2, 8, 2, 2}, []int{2, 2, 8, 2, 2}, []int{1, 1, 0, 1, 0})
	r := BuildReport(d)
	if !hasFinding(r, "You liked Setup 3 (8 of 10) a lot, but none of it made your picks.") {
		t.Fatalf("present: %q", r.Findings)
	}
	// It has a pick: absent.
	votes(d, []int{2, 2, 8, 2, 2}, []int{2, 2, 8, 2, 2}, []int{1, 1, 1, 1, 0})
	if r := BuildReport(d); hasFinding(r, "none of it") {
		t.Fatalf("with a pick: %q", r.Findings)
	}
	// Fewer than three likes: absent (2 of 2-like sets are high rate only on small sets).
	d = repDoc(24, 2, 11, 11)
	votes(d, []int{2, 1, 1}, []int{2, 1, 1}, []int{0, 1, 1})
	if r := BuildReport(d); hasFinding(r, "none of it") {
		t.Fatalf("two likes: %q", r.Findings)
	}
	// A rate below twice the overall rate: absent.
	d = repDoc(20, 10, 10)
	votes(d, []int{5, 4}, []int{5, 4}, []int{0, 1})
	if r := BuildReport(d); hasFinding(r, "none of it") {
		t.Fatalf("rate: %q", r.Findings)
	}
	// At most two named, highest rate first.
	d = repDoc(100, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10)
	votes(d, []int{5, 8, 9, 0, 0, 0, 0, 0, 0, 0}, []int{5, 8, 9, 0, 0, 0, 0, 0, 0, 0}, make([]int, 10))
	r = BuildReport(d)
	if !hasFinding(r, "You liked Setup 3 (9 of 10) and Setup 2 (8 of 10) a lot") || hasFinding(r, "Setup 1 (5") {
		t.Fatalf("two named: %q", r.Findings)
	}
}

func TestFindingSkippedSets(t *testing.T) {
	d := repDoc(50, 10, 10, 10, 10, 10)
	votes(d, []int{3, 0, 0, 0, 0}, []int{3, 0, 0, 0, 0}, make([]int, 5))
	r := BuildReport(d)
	if !hasFinding(r, "4 sets got no likes at all (Setup 2, Setup 3, Setup 4…).") {
		t.Fatalf("many: %q", r.Findings)
	}
	votes(d, []int{3, 3, 3, 3, 0}, []int{3, 3, 3, 3, 0}, make([]int, 5))
	if r := BuildReport(d); !hasFinding(r, "1 set got no likes at all (Setup 5).") {
		t.Fatalf("one: %q", r.Findings)
	}
	// Everything liked at least once: absent.
	votes(d, []int{1, 1, 1, 1, 1}, []int{1, 1, 1, 1, 1}, make([]int, 5))
	if r := BuildReport(d); hasFinding(r, "no likes at all") {
		t.Fatalf("all liked: %q", r.Findings)
	}
	// Round 1 without a like: absent.
	d.Funnel = funnelOf(&evs{})
	if r := BuildReport(d); hasFinding(r, "no likes at all") {
		t.Fatalf("no likes: %q", r.Findings)
	}
}

func TestFindingShootArc(t *testing.T) {
	// 30 photos: the first ten and the last ten.
	arc := func(first, last int) FunnelReport {
		d := repDoc(30, 10, 10, 10)
		votes(d, []int{first, 0, last}, []int{first, 0, last}, make([]int, 3))
		// votes likes the first items of each set; the last third is set 3, as wanted.
		return BuildReport(d)
	}
	if r := arc(2, 5); !hasFinding(r, "You liked the end of the shoot most: 50% vs 20%.") {
		t.Fatalf("end: %q", r.Findings)
	}
	if r := arc(5, 2); !hasFinding(r, "You liked the start of the shoot most: 50% vs 20%.") {
		t.Fatalf("start: %q", r.Findings)
	}
	if r := arc(4, 5); hasFinding(r, "of the shoot most") { // 1.25×
		t.Fatalf("close: %q", r.Findings)
	}
	if r := arc(0, 1); hasFinding(r, "of the shoot most") { // one is 0, the other 10 % → present
		// 10 % is the threshold: present is right.
	} else {
		t.Fatalf("zero vs 10%%: %q", r.Findings)
	}
	if r := arc(0, 0); hasFinding(r, "of the shoot most") {
		t.Fatalf("none: %q", r.Findings)
	}
	// A like in the far thirds is needed: 2 photos is below a third of anything.
	if r := BuildReport(repDoc(2, 2)); hasFinding(r, "of the shoot most") {
		t.Fatalf("tiny: %q", r.Findings)
	}
	// Zero vs below 10 %: absent (a 20-photo shoot, 6-photo thirds, one like = 17 %: present; none below).
	d := repDoc(30, 10, 10, 10)
	d.Funnel = funnelOf(&evs{list: []FunnelEvent{{R: 1, I: 29, V: 1, T: 1}}}) // 1 of 10 = 10 %
	if r := BuildReport(d); !hasFinding(r, "10% vs 0%") {
		t.Fatalf("10%%: %q", r.Findings)
	}
	d = repDoc(60, 20, 20, 20)
	d.Funnel = funnelOf(&evs{list: []FunnelEvent{{R: 1, I: 59, V: 1, T: 1}}}) // 1 of 20 = 5 %
	if r := BuildReport(d); hasFinding(r, "of the shoot most") {
		t.Fatalf("5%%: %q", r.Findings)
	}
}

func TestFindingPace(t *testing.T) {
	d := repDoc(10, 10)
	e := &evs{}
	e.add(1, 0, 1, 0)
	e.add(1, 1, 1, 2100)
	d.Funnel = funnelOf(e)
	r := BuildReport(d)
	if !hasFinding(r, "Round 1 took 2.1 s a photo (median).") || hasFinding(r, "the final") {
		t.Fatalf("round 1 only: %q", r.Findings)
	}
	e.add(4, 0, 1, 10000)
	e.add(4, 1, 1, 19000)
	d.Funnel = funnelOf(e)
	if r := BuildReport(d); !hasFinding(r, "Round 1 took 2.1 s a photo (median); the final took 9.0 s.") {
		t.Fatalf("both: %q", r.Findings)
	}
	// Without Round 1 timings there is no pace line.
	d.Funnel = funnelOf(&evs{list: []FunnelEvent{{R: 1, I: 0, V: 1, T: 0}}})
	if r := BuildReport(d); hasFinding(r, "took") {
		t.Fatalf("no pace: %q", r.Findings)
	}
}

func TestFindingFlaws(t *testing.T) {
	d := repDoc(20, 10, 10)
	// Setup 1: 6 good enough, 2 go on (4 cut); Setup 2: 2 good enough, both cut (too small to be "hardest").
	votes(d, []int{6, 2}, []int{2, 0}, []int{0, 0})
	r := BuildReport(d)
	if r.Good != 8 || r.Survived != 2 || r.Cut != 6 {
		t.Fatalf("numbers: %+v", r)
	}
	if !hasFinding(r, "Flaws cut 6 of your 8 good-enough photos (75%); hardest on Setup 1 (4 of 6).") {
		t.Fatalf("present: %q", r.Findings)
	}
	// Nothing cut: absent.
	votes(d, []int{6, 2}, []int{6, 2}, []int{0, 0})
	if r := BuildReport(d); hasFinding(r, "Flaws cut") {
		t.Fatalf("absent: %q", r.Findings)
	}
	// Only small sets: no hardest set named.
	votes(d, []int{2, 2}, []int{1, 1}, []int{0, 0})
	if r := BuildReport(d); !hasFinding(r, "Flaws cut 2 of your 4 good-enough photos (50%).") {
		t.Fatalf("small sets: %q", r.Findings)
	}
}

func TestFindingsOrderAndLimit(t *testing.T) {
	d := repDoc(60, 10, 10, 10, 10, 10, 10)
	votes(d, []int{9, 0, 0, 0, 1, 0}, []int{9, 0, 0, 0, 1, 0}, []int{5, 0, 0, 0, 0, 0})
	for k := range d.Funnel.Events {
		d.Funnel.Events[k].T = int64(k) * 1500
	}
	r := BuildReport(d)
	if len(r.Findings) > 7 || len(r.Findings) < 4 {
		t.Fatalf("findings: %q", r.Findings)
	}
	order := []string{"favourite", "come from", "none of it", "no likes at all", "of the shoot most", "Flaws cut", "took"}
	last := -1
	for _, f := range r.Findings {
		pos := slices.IndexFunc(order, func(s string) bool { return strings.Contains(f, s) })
		if pos <= last {
			t.Fatalf("findings out of order: %q", r.Findings)
		}
		last = pos
	}
}

func goldenReport() (FunnelReport, string) {
	d := repDoc(10, 4, 3, 2) // item 9 is not grouped
	e := &evs{}
	for _, i := range []int{0, 1, 2, 4, 5, 9} {
		e.add(1, i, 1, int64(i)*1000+1000)
	}
	for _, i := range []int{0, 1, 2, 4, 5, 9} {
		e.add(2, i, 1, 20000)
	}
	e.add(3, 1, -1, 21000)
	e.add(4, 2, 1, 24000)
	e.add(4, 0, 1, 27000)
	d.Funnel = funnelOf(e)
	d.Name = "Spring | proofs"
	return BuildReport(d), d.Name
}

func TestMarkdownGolden(t *testing.T) {
	r, name := goldenReport()
	want := `# Rounds report: Spring | proofs

You've liked 6 of 10 so far, 6 are good enough, 5 went on to the final and 2 are picked so far. 26 s of deciding so far.

Liked most first: most picks, then the score (picks × 9 + went on × 3 + good enough × 2 + liked).

| Set | Photos | Liked | Good enough | Went on | Picks | Score |
|---|---|---|---|---|---|---|
| Setup 1 | DSC01001.ARW–DSC01004.ARW | 3 of 4 (75%) | 3 | 2 | 2 | 33 |
| Setup 2 | DSC01005.ARW–DSC01007.ARW | 2 of 3 (67%) | 2 | 2 | 0 | 12 |
| Not grouped | DSC01010.ARW | 1 of 1 (100%) | 1 | 1 | 0 | 6 |
| Setup 3 | DSC01008.ARW–DSC01009.ARW | 0 of 2 (0%) | 0 | 0 | 0 | 0 |

## Findings

- Setup 1 is your favourite: 2 of your 2 picks, and you liked 3 of its 4.
- 1 set got no likes at all (Setup 3).
- You liked the start of the shoot most: 100% vs 33%.
- Flaws cut 1 of your 6 good-enough photos (17%); hardest on Setup 1 (1 of 3).
- Round 1 took 1.0 s a photo (median); the final took 3.0 s.
` + "\n## Your picks\n\n```text\nDSC01003.ARW\nDSC01001.ARW\n```\n"
	if got := r.Markdown(name); got != want {
		t.Fatalf("markdown mismatch\n--- got ---\n%s\n--- want ---\n%s", got, want)
	}
	r.Finished = true
	got := r.Markdown("S")
	if !strings.Contains(got, "You picked 2 from 10 in 4 rounds: 6 liked in round 1, 6 good enough, 5 went on to the final. 26 s of deciding.") || strings.Contains(got, "so far") {
		t.Fatalf("finished headline:\n%s", got)
	}
	r.Chunks = true
	if got := r.Markdown("S"); !strings.Contains(got, "plain chunks of 30") {
		t.Fatalf("chunks note missing:\n%s", got)
	}
}

func TestDurationAndNumbers(t *testing.T) {
	for _, c := range []struct {
		ms   int64
		want string
	}{{0, "0 s"}, {45000, "45 s"}, {59600, "1 min"}, {420000, "7 min"}, {4320000, "1 h 12 min"}, {3600000, "1 h 0 min"}} {
		if got := duration(c.ms); got != c.want {
			t.Errorf("duration(%d) = %q want %q", c.ms, got, c.want)
		}
	}
	for n, want := range map[int]string{5: "5", 999: "999", 1000: "1,000", 1284: "1,284", 1234567: "1,234,567"} {
		if got := thousands(n); got != want {
			t.Errorf("thousands(%d) = %q", n, got)
		}
	}
}

func TestCSV(t *testing.T) {
	r, _ := goldenReport()
	r.Sets[1].Name = `Setup "2", second`
	rows, err := csv.NewReader(strings.NewReader(string(r.CSV()))).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 5 {
		t.Fatalf("rows: %d", len(rows))
	}
	if got := strings.Join(rows[0], ","); got != "set,key,first,last,photos,liked,like_rate,good_enough,went_on,picks,score,rank" {
		t.Fatalf("header: %s", got)
	}
	// Shooting order, quoting survives a round trip.
	want := [][]string{
		{"Setup 1", "0", "DSC01001.ARW", "DSC01004.ARW", "4", "3", "0.750", "3", "2", "2", "33", "1"},
		{`Setup "2", second`, "1", "DSC01005.ARW", "DSC01007.ARW", "3", "2", "0.667", "2", "2", "0", "12", "2"},
		{"Setup 3", "2", "DSC01008.ARW", "DSC01009.ARW", "2", "0", "0.000", "0", "0", "0", "0", "4"},
		{"Not grouped", "-1", "DSC01010.ARW", "DSC01010.ARW", "1", "1", "1.000", "1", "1", "0", "6", "3"},
	}
	for i, w := range want {
		if !slices.Equal(rows[i+1], w) {
			t.Errorf("row %d: %q want %q", i, rows[i+1], w)
		}
	}
	if !strings.Contains(string(r.CSV()), `"Setup ""2"", second"`) {
		t.Fatalf("not RFC 4180 quoted: %s", r.CSV())
	}
}
