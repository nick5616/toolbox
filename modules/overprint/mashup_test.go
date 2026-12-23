package overprint

import (
	"testing"

	"toolbox/modules/overprint/mash"
)

// The promises a record keeps, on generated songs.
func TestARecordUsesEverythingAndKeepsGoing(t *testing.T) {
	doc, look := sheet(t)
	for _, form := range mash.Forms {
		for seed := range int64(4) {
			p, err := pullMash(doc, look, PrintOptions{Seed: seed + 1}, form.ID, 0)
			if err != nil {
				t.Fatal(err)
			}
			shifts := map[string]float64{}
			for _, s := range p.Shifts {
				shifts[s.Group] = s.Semitones
				if s.Semitones < -3 || s.Semitones > 3 {
					t.Errorf("%s/%d: a voice moves %v semitones", form.ID, seed, s.Semitones)
				}
			}
			st := mash.Measure(mashRequest(doc, look), mash.Record{BPM: p.BPM, Bars: p.Bars, Blocks: p.Blocks, Sections: p.Sections, Shifts: shifts})
			if st.Seconds < 150 || st.Seconds > 240 {
				t.Errorf("%s/%d lasts %.0f s", form.ID, seed, st.Seconds)
			}
			for _, g := range doc.Groups {
				for _, tr := range g.Tracks {
					least := 0.12
					if isVoice(tr.Role) {
						least = 0.20
					}
					if st.Share[tr.ID] < least {
						t.Errorf("%s/%d: the %s of %s is heard %.0f%% of the time\n%s", form.ID, seed, tr.Role, g.Name, 100*st.Share[tr.ID], st.Strip)
					}
				}
			}
			if st.Voiced < 0.65 || st.Band < 0.85 || st.Hole > 2 || st.ShortVocal > 0 || st.Reuse > 3 {
				t.Errorf("%s/%d: voice %.2f band %.2f hole %d short %d reuse %d\n%s", form.ID, seed, st.Voiced, st.Band, st.Hole, st.ShortVocal, st.Reuse, st.Strip)
			}
		}
	}
}

func TestARemixUsesItsOwnStems(t *testing.T) {
	doc, look := sheet(t)
	doc.Groups = doc.Groups[:1]
	for _, form := range mash.RemixForms {
		p, err := pullMash(doc, look, PrintOptions{Seed: 3}, form.ID, 0)
		if err != nil {
			t.Fatal(err)
		}
		used := map[string]bool{}
		for _, b := range p.Blocks {
			used[b.Source] = true
		}
		for _, tr := range doc.Groups[0].Tracks {
			if !used[tr.ID] {
				t.Errorf("%s leaves out the %s", form.ID, tr.Role)
			}
		}
		if secs := p.Bars * 240 / p.BPM; secs < 150 || secs > 240 {
			t.Errorf("%s lasts %.0f s", form.ID, secs)
		}
	}
}
