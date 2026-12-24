package overprint

import (
	"math"
	"testing"

	"toolbox/core/arrange"
)

// A record commits: one tune and one voice at a time unless it is asked for
// more, as long as she asked, never empty.
func TestARecipeIsKept(t *testing.T) {
	doc, look := sheetOf(t, map[string]float64{"Alpha": 118, "Beta": 122, "Gamma": 126, "Delta": 120})
	role := map[string]arrange.Role{}
	for _, g := range doc.Groups {
		for _, x := range g.Tracks {
			role[x.ID] = x.Role
		}
	}
	most := func(r Recipe) (busy float64, minutes float64) {
		doc.Recipe = &r
		p, err := Pull(doc, look, PrintOptions{Seed: 4})
		if err != nil {
			t.Fatal(err)
		}
		sum, n := 0.0, int(p.Bars)
		for bar := range n {
			at, tunes := map[string]bool{}, 0
			for _, b := range p.Blocks {
				if b.Bar <= float64(bar)+0.5 && b.Bar+b.Bars > float64(bar)+0.5 && role[b.Source] != "" && !at[b.Source] {
					at[b.Source] = true
					if role[b.Source] == arrange.RoleMusic {
						tunes++
					}
				}
			}
			if len(at) == 0 {
				t.Errorf("%+v: nothing plays in bar %d", r, bar)
			}
			if len(at) > r.atOnce()+1 { // a voice may lean over a bar line
				t.Errorf("%+v: %d at once in bar %d, asked for %d", r, len(at), bar, r.atOnce())
			}
			if r.Busy < 0.3 && tunes > 1 {
				t.Errorf("%+v: two tunes in bar %d", r, bar)
			}
			sum += float64(len(at))
		}
		if p.Recipe == nil || *p.Recipe != r {
			t.Errorf("the print forgot its recipe: %+v", p.Recipe)
		}
		return sum / float64(n), p.Bars * 4 / p.BPM
	}
	calm, a := most(Recipe{Minutes: 2, Busy: 0, Variety: 0.5})
	full, b := most(Recipe{Minutes: 8, Busy: 1, Variety: 0.5})
	if math.Abs(a-2) > 0.3 || math.Abs(b-8) > 0.3 {
		t.Errorf("asked for 2 and 8 minutes, got %.1f and %.1f", a, b)
	}
	if full < calm+1.5 {
		t.Errorf("packed (%.1f) is hardly fuller than calm (%.1f)", full, calm)
	}
}

// Eight songs and six at once: the sections that should be full are, and every
// song gets on ("it only ever puts like 3 at a time even though i have it set
// to 6").
func TestManySongsAllGetOn(t *testing.T) {
	doc, look := sheetOf(t, map[string]float64{"A": 128, "B": 122, "C": 126, "D": 120, "E": 134, "F": 131, "G": 138, "H": 125})
	role, song := map[string]arrange.Role{}, map[string]string{}
	for _, g := range doc.Groups {
		for _, x := range g.Tracks {
			role[x.ID], song[x.ID] = x.Role, g.ID
		}
	}
	doc.Recipe = &Recipe{Minutes: 2.5, Busy: 0.8, Variety: 0.45}
	for seed := int64(1); seed <= 6; seed++ {
		p, err := Pull(doc, look, PrintOptions{Seed: seed})
		if err != nil {
			t.Fatal(err)
		}
		songs, sum, full := map[string]bool{}, 0, 0
		for bar := range int(p.Bars) {
			at, bass, sing := map[string]bool{}, 0, 0
			for _, b := range p.Blocks {
				if b.Bar <= float64(bar)+0.5 && b.Bar+b.Bars > float64(bar)+0.5 && role[b.Source] != "" && !at[b.Source] {
					at[b.Source], songs[song[b.Source]] = true, true
					switch role[b.Source] {
					case arrange.RoleBass:
						bass++
					case arrange.RoleLeadVocal:
						sing++
					}
				}
			}
			sum += len(at)
			if len(at) >= 6 {
				full++
			}
			if len(at) > 7 || bass > 1 || sing > 2 {
				t.Errorf("seed %d bar %d: %d at once, %d basses, %d singers", seed, bar, len(at), bass, sing)
			}
		}
		avg := float64(sum) / p.Bars
		t.Logf("seed %d: %d songs, %.1f at once, full %.0f%%", seed, len(songs), avg, 100*float64(full)/p.Bars)
		if len(songs) < 7 || avg < 4.6 {
			t.Errorf("seed %d: %d of 8 songs, %.1f at once", seed, len(songs), avg)
		}
	}
}

// How mashed up it gets: one song at a time, or everybody in one section
// ("obviously not at the same time, that would sound terrible with 10 songs").
func TestSongsASection(t *testing.T) {
	doc, look := sheetOf(t, map[string]float64{"A": 128, "B": 122, "C": 126, "D": 120, "E": 134, "F": 131, "G": 138, "H": 125})
	role, song := map[string]arrange.Role{}, map[string]string{}
	for _, g := range doc.Groups {
		for _, x := range g.Tracks {
			role[x.ID], song[x.ID] = x.Role, g.ID
		}
	}
	for _, r := range []Recipe{{4, 0.4, 0.5, 1, 1, 0}, {4, 0.4, 0.5, 2, 2, 0}, {4, 0.4, 0.5, 2, 4, 0}, {4, 0.4, 0.5, 6, 8, 0}, {4, 0.8, 0.5, 8, 8, 0}, {3, 0, 0.5, 3, 5, 0}} {
		for seed := int64(1); seed <= 4; seed++ {
			doc.Recipe = &r
			p, err := Pull(doc, look, PrintOptions{Seed: seed})
			if err != nil {
				t.Fatal(err)
			}
			all, lo, hi, sum := map[string]bool{}, 99, 0, 0
			for _, s := range p.Sections {
				in := map[string]bool{}
				for _, b := range p.Blocks {
					if role[b.Source] != "" && b.Section == s.ID && len(b.ID) > 3 && b.ID[:3] != "in-" {
						in[song[b.Source]], all[song[b.Source]] = true, true
					}
				}
				lo, hi, sum = min(lo, len(in)), max(hi, len(in)), sum+len(in)
			}
			most, crowd := 0, 0
			for bar := range int(p.Bars) {
				at, bass, sing := map[string]bool{}, 0, 0
				for _, b := range p.Blocks {
					if b.Bar <= float64(bar)+0.5 && b.Bar+b.Bars > float64(bar)+0.5 && role[b.Source] != "" && !at[b.Source] {
						at[b.Source] = true
						switch role[b.Source] {
						case arrange.RoleBass:
							bass++
						case arrange.RoleLeadVocal:
							sing++
						}
					}
				}
				most = max(most, len(at))
				if bass > 1 || sing > 2 {
					crowd++
				}
				if len(at) == 0 {
					t.Errorf("%+v seed %d: nothing in bar %d", r, seed, bar)
				}
			}
			t.Logf("%d-%d at %d: %d songs, %d to %d a section, %.1f on average, %d tracks at most, %d crowded bars of %.0f", r.From, r.To, r.atOnce(), len(all), lo, hi, float64(sum)/float64(len(p.Sections)), most, crowd, p.Bars)
			if hi > r.To {
				t.Errorf("%+v seed %d: %d songs in a section", r, seed, hi)
			}
			if r.To >= 5 && hi < r.To-2 {
				t.Errorf("%+v seed %d: never more than %d", r, seed, hi)
			}
			if r.To == 1 && len(all) < 6 {
				t.Errorf("only %d songs had a turn", len(all))
			}
			if r.To > 1 && most > r.atOnce()+1 || crowd > 2 {
				t.Errorf("%+v seed %d: %d at once, %d crowded bars", r, seed, most, crowd)
			}
		}
	}
}
