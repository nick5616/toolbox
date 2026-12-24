package overprint

import (
	"math"
	"strings"
	"testing"

	"toolbox/core/arrange"
)

func TestWhatCountsAsAJoke(t *testing.T) {
	for _, w := range []string{"Fuck", "fuckin", "motherfucker", "shit", "bullshit", "damn", "f***", "asshole", "bitches"} {
		if !swearWord.MatchString(w) {
			t.Errorf("%s isn't a swear", w)
		}
	}
	for _, w := range []string{"class", "hello", "assume", "shell", "dictionary", "cocktail", "ship", "hitting", "life", "passed"} {
		if swearWord.MatchString(w) || shoutWord.MatchString(w) {
			t.Errorf("%s counts", w)
		}
	}
	for _, w := range []string{"Heyyy", "yeah", "woooo", "OH", "no"} {
		if !shoutWord.MatchString(w) {
			t.Errorf("%s isn't a shout", w)
		}
	}
}

// swearing is the composed sheet with a swear in the middle of every sung line.
func swearing(t *testing.T) (Document, Lookup, Print) {
	doc, look, p := composed(t)
	return doc, func(path string) *arrange.Track {
		tr := look(path)
		if tr == nil || len(tr.Phrases) == 0 {
			return tr
		}
		out := *tr
		for _, l := range tr.Phrases {
			d := (l.EndMs - l.StartMs) / 4
			for k, w := range []string{"well", "Fuck!", "my", "life"} {
				out.Sung = append(out.Sung, arrange.Word{Text: w, StartMs: l.StartMs + float64(k)*d, EndMs: l.StartMs + (float64(k)+0.9)*d})
			}
		}
		return &out
	}, p
}

func TestTheLineEndsOnTheWordAndEverythingStops(t *testing.T) {
	doc, look, p := swearing(t)
	p.Twists = []Twist{{ID: TwistJoke, Amount: 0.4, Seed: 3, Set: map[string]float64{"shouts": 0, "roll": 0}}}
	b := BuildScore(doc, p, look)
	said, cut, band := 0, 0, 0
	role := map[string]arrange.Role{}
	for _, s := range b.Score.Sources {
		role[s.ID] = s.Role
	}
	for _, x := range b.Score.Blocks {
		if strings.HasPrefix(x.ID, "tw-joke") {
			said++
			if d := math.Mod(x.Bar*4, 1); d > 1e-6 && d < 1-1e-6 {
				t.Errorf("off the beat at %g", x.Bar)
			}
			if x.Bars > 0.5+eps || x.Bars < 0.02 {
				t.Errorf("a word of %g bars", x.Bars)
			}
		}
		for _, m := range x.Moves {
			if strings.HasPrefix(m.ID, "tw-joke") && m.Kind == arrange.MoveDropOut {
				if partOfRole(role[x.Source]) == "voice" {
					cut++
				} else {
					band++
				}
			}
		}
	}
	if said == 0 || cut == 0 || band == 0 {
		t.Fatalf("%d said, %d lines cut, %d stops", said, cut, band)
	}
	t.Logf("%d said, %d lines cut, %d stops", said, cut, band)
	p.Twists[0].Set["clean"], p.Twists[0].Set["cut"] = 1, 0
	for _, x := range BuildScore(doc, p, look).Score.Blocks {
		if strings.HasPrefix(x.ID, "tw-joke") && !x.Reverse {
			t.Error("the radio edit lets one through")
			break
		}
	}
}
