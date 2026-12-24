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
