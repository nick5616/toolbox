package overprint

import (
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
)

func TestQuietSaysWhatIsDrawnButSilent(t *testing.T) {
	p := Print{BPM: 240, Bars: 16, Blocks: []arrange.Block{{Source: "v", Bar: 0, Bars: 8}, {Source: "v", Bar: 8, Bars: 8}, {Source: "d", Bar: 0, Bars: 16}}} // a bar a second
	b := Built{Marks: []Mark{{Source: "v", Bar: 4, Bars: 4, Twist: "strip-back"}, {Source: "v", Bar: 0, Bars: 16, Twist: "swing"}}}
	b.Score.Sources = []arrange.Source{{ID: "v", Bars: 60}, {ID: "d", Bars: 60}}
	plan := arrange.SoundPlan{Lanes: []arrange.SoundLane{
		{ID: "lv", Clips: []arrange.SoundClip{{AtSec: 0, Sec: 4}, {AtSec: 8, Sec: 8, Env: []arrange.SoundPoint{{Sec: 0, V: 1}, {Sec: 5.9, V: 1}, {Sec: 6, V: 0}}}}},
		{ID: "ld", Clips: []arrange.SoundClip{{AtSec: 0, Sec: 16}}},
	}}
	got := quietFrom(p, b, loud(p, plan, []render.Lane{{ID: "lv", Source: "v"}, {ID: "ld", Source: "d"}}))
	if len(got) != 2 || got[0] != (Mark{Source: "v", Bar: 4, Bars: 4, Twist: "strip-back"}) || got[1].Bar != 14 || got[1].Bars != 2 || got[1].Twist != "" {
		t.Errorf("%+v", got)
	}
}

func TestATwistLeavesSparedBlocksAlone(t *testing.T) {
	mk := func(without ...string) Built {
		b := Built{}
		b.Score.TempoBPM, b.Score.Bars = 120, 32
		b.Score.Sources = []arrange.Source{{ID: "v", Bars: 60, Role: arrange.RoleLeadVocal}, {ID: "w", Bars: 60, Role: arrange.RoleLeadVocal}}
		b.Score.Blocks = []arrange.Block{{ID: "1", Source: "v", Bars: 32, Without: without}, {ID: "2", Source: "w", Bars: 32}}
		return b
	}
	p := Print{BPM: 120, Bars: 32, Sections: []arrange.Section{{ID: "a", Name: "Verse", Bars: 16}, {ID: "b", Name: "Chorus", Bar: 16, Bars: 16}}, Twists: []Twist{{ID: "telephone", Amount: 1, Seed: 1}}}
	touched := func(b Built) map[string]bool {
		out := map[string]bool{}
		for _, m := range twist(Document{}, p, &b) {
			out[m.Source] = true
		}
		if len(b.Score.Blocks) < 2 {
			t.Fatal("a spared block was lost")
		}
		return out
	}
	for _, c := range []struct {
		without []string
		v       bool
	}{{nil, true}, {[]string{"telephone"}, false}, {[]string{"*"}, false}, {[]string{"echo-word"}, true}} {
		if got := touched(mk(c.without...)); got["v"] != c.v || !got["w"] {
			t.Errorf("without %v: %v", c.without, got)
		}
	}
}
