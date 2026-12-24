package overprint

import (
	"fmt"
	"math"
	"reflect"
	"slices"
	"testing"

	"toolbox/core/arrange"
	"toolbox/modules/overprint/mash"
)

// composed is the generated two-song sheet with a print on it.
func composed(t *testing.T) (Document, Lookup, Print) {
	t.Helper()
	doc, look := sheet(t)
	p, err := FirstPrint(doc, look, 3)
	if err != nil {
		t.Fatal(err)
	}
	doc.Prints = []Print{p}
	return doc, look, p
}

// shape is a print's blocks without their new IDs.
func shape(p Print) []string {
	var out []string
	for _, b := range p.Blocks {
		out = append(out, fmt.Sprintf("%s %.3f %.3f %.3f %v", b.Source, b.Bar, b.Bars, b.Offset, b.Loop))
	}
	slices.Sort(out)
	return out
}

func TestLanesAreTheSameBySeedKeepWhatIsLockedAndNeverPlaySilence(t *testing.T) {
	doc, look, p := composed(t)
	locked := p.Blocks[len(p.Blocks)/2]
	doc.Prints[0].Locked = []string{locked.ID}
	for _, g := range doc.Groups {
		for _, tr := range g.Tracks {
			l, err := readLane(doc, tr.ID, p.BPM, look)
			if err != nil {
				t.Fatal(err)
			}
			for seed := range int64(6) {
				for _, how := range []string{"fill", "shuffle"} {
					ask := LaneAsk{Source: tr.ID, How: how, Seed: seed, From: float64(8 * (seed % 3)), Bars: float64(8 * (seed % 3))}
					a, err := laneIdea(doc, p.ID, ask, look)
					if err != nil {
						continue
					}
					b, _ := laneIdea(doc, p.ID, ask, look)
					if !reflect.DeepEqual(shape(a.Doc.Prints[0]), shape(b.Doc.Prints[0])) || a.Said != b.Said {
						t.Fatalf("%s %s %d isn't the same twice", tr.Role, how, seed)
					}
					got := a.Doc.Prints[0].Blocks
					if !slices.ContainsFunc(got, func(x arrange.Block) bool {
						return x.ID == locked.ID && x.Bar == locked.Bar && x.Offset == locked.Offset
					}) {
						t.Fatalf("%s %s %d moved the locked block", tr.Role, how, seed)
					}
					for _, x := range got {
						if slices.ContainsFunc(p.Blocks, func(o arrange.Block) bool { return o.ID == x.ID }) || x.Source != tr.ID {
							continue
						}
						if !slices.ContainsFunc(steps(x.Bars), func(k float64) bool { return l.has(math.Floor(x.Offset + k + 0.5)) }) {
							t.Errorf("%s %s %d lays silence: %+v", tr.Role, how, seed, x)
						}
					}
				}
			}
		}
	}
	if !reflect.DeepEqual(doc.Prints[0].Blocks, p.Blocks) {
		t.Fatal("the document it was given changed")
	}
}

func steps(bars float64) (out []float64) {
	for k := 0.0; k < math.Max(1, bars); k++ {
		out = append(out, k)
	}
	return out
}

func TestEveryOldAngleMapsToTwists(t *testing.T) {
	for _, id := range []string{"basslines-side", "between-the-words", "twenty-years-later", "never-gets-there", "one-word", "the-other-person", "next-door",
		"speedrun", "voicemail", "last-one-standing", "stuck-record", "walking-backwards", "thrown", "lighthouse"} {
		got := twistsFor(id, 1)
		if len(got) == 0 {
			t.Errorf("%s maps to nothing", id)
		}
		for _, x := range got {
			if _, ok := twistByID(x.ID); !ok {
				t.Errorf("%s maps to %s, which isn't a twist", id, x.ID)
			}
		}
	}
	if len(twistsFor("", 1)) != 0 || len(TwistKinds) < 10 || len(TwistKinds) > 12 {
		t.Fatal("no angle means no twist, and there are ten to twelve")
	}
}

// soundsAt is everything a score does to one source at one moment.
func soundsAt(b Built, source string, at float64) []string {
	var out []string
	for _, x := range b.Score.Blocks {
		if x.Source != source || x.Muted || at < x.Bar || at >= x.Bar+x.Bars {
			continue
		}
		speed := x.Speed
		if speed <= 0 {
			speed = 1
		}
		s := fmt.Sprintf("read %.3f at %g gain %.1f", x.Offset+(at-x.Bar)*speed, speed, x.GainDB)
		for _, m := range x.Moves {
			if at >= x.Bar+m.At && at < x.Bar+m.At+m.Bars {
				s += fmt.Sprintf(" %s", m.Kind)
			}
		}
		for _, e := range x.Effects {
			if at >= x.Bar+e.At && (e.Bars <= 0 || at < x.Bar+e.At+e.Bars) {
				s += " " + e.Effect
			}
		}
		out = append(out, s)
	}
	slices.Sort(out)
	return out
}

func TestTwistsChangeOnlyWhereTheyMarkAndNeverThePrint(t *testing.T) {
	doc, look, p := composed(t)
	plain := BuildScore(doc, p, look)
	before := shape(p)
	for _, k := range TwistKinds {
		q := p
		q.Twists = []Twist{{ID: k.ID, Amount: 0.6, Seed: 1}}
		got := BuildScore(doc, q, look)
		if !reflect.DeepEqual(shape(q), before) || !reflect.DeepEqual(plain.Score.Blocks, BuildScore(doc, p, look).Score.Blocks) {
			t.Fatalf("%s changed the print's blocks", k.ID)
		}
		if len(got.Marks) == 0 {
			t.Errorf("%s does nothing", k.ID)
		}
		changed := 0
		for _, src := range plain.Score.Sources {
			for at := 0.0625; at < p.Bars; at += 0.125 {
				if reflect.DeepEqual(soundsAt(plain, src.ID, at), soundsAt(got, src.ID, at)) {
					continue
				}
				changed++
				if !slices.ContainsFunc(got.Marks, func(m Mark) bool {
					return m.Source == src.ID && m.Twist == k.ID && at >= m.Bar-1e-6 && at < m.Bar+m.Bars+1e-6
				}) {
					t.Errorf("%s changes %s at bar %.2f, which it doesn't mark", k.ID, src.Role, at)
					break
				}
			}
		}
		if changed == 0 {
			t.Errorf("%s can't be heard", k.ID)
		}
	}
}

func TestThreeSongsAllComeThroughAndAMustIsPlain(t *testing.T) {
	doc, look := sheetOf(t, map[string]float64{"Alpha": 118, "Beta": 122, "Gamma": 126})
	doc.Groups[2].Must = []string{"drums", "band"}
	for seed := range int64(3) {
		p, err := Pull(doc, look, PrintOptions{Seed: seed + 1})
		if err != nil {
			t.Fatal(err)
		}
		st := mash.Measure(mashRequest(doc, look), mash.Record{BPM: p.BPM, Bars: p.Bars, Blocks: p.Blocks, Sections: p.Sections})
		for i, g := range doc.Groups {
			for _, tr := range g.Tracks {
				want := 0.07 // a must takes most of the room
				if i == 2 && !isVoice(tr.Role) {
					want = 0.4
				}
				if st.Share[tr.ID] < want {
					t.Errorf("seed %d: %s of %s is heard %.0f%% of the time", seed+1, tr.Role, g.Name, 100*st.Share[tr.ID])
				}
			}
		}
	}
}

func TestBringingASongInMakesItPlain(t *testing.T) {
	doc, look, p := composed(t)
	g := doc.Groups[1]
	got, err := bringIdea(doc, p.ID, g.ID, []string{"voice", "drums", "band"}, 5, look)
	if err != nil {
		t.Fatal(err)
	}
	q := got.Doc.Prints[0]
	st := mash.Measure(mashRequest(doc, look), mash.Record{BPM: q.BPM, Bars: q.Bars, Blocks: q.Blocks, Sections: q.Sections})
	for _, tr := range g.Tracks {
		if st.Share[tr.ID] < 0.45 {
			t.Errorf("%s is heard %.0f%% of the time: %s", tr.Role, 100*st.Share[tr.ID], got.Said)
		}
	}
}

func TestMessingWithItTouchesOnlyWhatWasAskedAndKeepsWhatIsLocked(t *testing.T) {
	doc, look, p := composed(t)
	locked := p.Blocks[1]
	doc.Prints[0].Locked = []string{locked.ID}
	form := func(p Print) (out []string) {
		for _, s := range p.Sections {
			out = append(out, fmt.Sprint(s.Name, s.Color, s.Bar, s.Bars))
		}
		return out
	}
	for seed := range int64(6) {
		for _, ask := range []MessAsk{{Arrangement: 0.4}, {Arrangement: 1}, {Sounds: 1}, {Parts: 1}} {
			got, err := messWith(doc, p.ID, ask, seed, look)
			if err != nil {
				t.Fatal(ask, err)
			}
			q := got.Doc.Prints[0]
			if same := slices.Equal(form(q), form(p)); same != (ask.Arrangement == 0) || got.Said == "" {
				t.Errorf("seed %d %+v: form the same %v: %s", seed, ask, same, got.Said)
			}
			if ask.Sounds == 1 && !reflect.DeepEqual(shape(q), shape(p)) && q.Drums == nil {
				t.Errorf("seed %d: sounds moved blocks", seed)
			}
			if !slices.ContainsFunc(q.Blocks, func(x arrange.Block) bool {
				return x.ID == locked.ID && x.Bar == locked.Bar && x.Offset == locked.Offset
			}) {
				t.Errorf("seed %d moved the locked block: %s", seed, got.Said)
			}
			again, _ := messWith(doc, p.ID, ask, seed, look)
			if again.Said != got.Said || !reflect.DeepEqual(shape(again.Doc.Prints[0]), shape(q)) {
				t.Errorf("seed %d isn't the same twice", seed)
			}
		}
	}
	got, err := rearrangeSection(doc, p.ID, p.Sections[1].ID, 3, look)
	if err != nil {
		t.Fatal(err)
	}
	if q := got.Doc.Prints[0]; q.Sections[1].Name == p.Sections[1].Name || q.Sections[1].Bars != p.Sections[1].Bars || q.Bars != p.Bars {
		t.Errorf("section: %s", got.Said)
	}
}
