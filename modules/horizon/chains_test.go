package horizon

import (
	"encoding/json"
	"strings"
	"testing"

	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
)

func TestPartChainsReachTheRender(t *testing.T) {
	d := NewDocument()
	d.Parts = []Part{
		{ID: "a", Path: "/a.wav", Name: "a", Role: arrange.RoleDrums, Bars: 4, Effects: []PartEffect{
			{ID: "fx1", Device: "filter", Params: map[string]float64{"amount": -0.6}},
			{ID: "fx2", Device: "echo", Off: true},
		}},
		{ID: "b", Path: "/b.wav", Name: "b", Role: arrange.RoleBass, Bars: 4},
		{ID: "c", Path: "/c.wav", Name: "c", Role: arrange.RoleMusic, Bars: 4, LeaveAs: true, Effects: []PartEffect{{ID: "fx3", Device: "echo"}}},
	}
	for _, p := range d.Parts {
		d.Paths[0].Blocks = append(d.Paths[0].Blocks, arrange.Block{ID: "k-" + p.ID, Source: p.ID, Bars: 8, Loop: true})
	}
	res, err := render.Build(withChains(render.Input{Score: ScoreOf(&d), Mix: true}, &d))
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for i, l := range res.Plan.Lanes {
		var ids []string
		for _, x := range l.Inserts {
			if !strings.HasPrefix(x.ID, "fx") {
				continue
			}
			if x.FromSec != 0 || x.ToSec != 0 {
				t.Errorf("%s is not on the whole way through: %v to %v", x.ID, x.FromSec, x.ToSec)
			}
			if x.Off {
				ids = append(ids, x.ID+" off")
			} else {
				ids = append(ids, x.ID)
			}
		}
		got[res.Lanes[i].Source] = strings.Join(ids, ",")
	}
	for source, want := range map[string]string{"a": "fx1,fx2 off", "b": "", "c": ""} {
		if got[source] != want {
			t.Errorf("chain of %s = %q, want %q", source, got[source], want)
		}
	}
}

// A piece without chains is written as it always was, and old pieces open.
func TestPartChainsInTheDocument(t *testing.T) {
	d := NewDocument()
	d.Parts = []Part{{ID: "a"}}
	raw, err := json.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "effects") {
		t.Errorf("a part without a chain writes one: %s", raw)
	}
	d.Parts[0].Effects = []PartEffect{{ID: "fx1", Device: "echo", Params: map[string]float64{"mix": 0.4}}}
	raw, err = json.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	var back Document
	if err := json.Unmarshal(raw, &back); err != nil {
		t.Fatal(err)
	}
	if len(back.Parts[0].Effects) != 1 || back.Parts[0].Effects[0].Params["mix"] != 0.4 {
		t.Errorf("chain didn't come back: %+v", back.Parts[0].Effects)
	}
}
