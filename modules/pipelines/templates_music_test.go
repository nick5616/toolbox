package pipelines

import (
	"encoding/json"
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/modules/cabinet"
	"toolbox/modules/horizon"
	"toolbox/modules/jam"
	"toolbox/modules/livingpage"
	"toolbox/modules/loopkit"
	"toolbox/modules/overprint"
	"toolbox/modules/paperwork"
)

func init() {
	for id, dec := range map[string]func(json.RawMessage) error{
		horizon.ModuleID: decodes[horizon.Options], overprint.ModuleID: decodes[overprint.Options],
		jam.ModuleID: decodes[jam.Options], cabinet.ModuleID: decodes[cabinet.Options],
		loopkit.ModuleID: decodes[loopkit.Options], livingpage.ModuleID: decodes[livingpage.Options],
		paperwork.ModuleID: decodes[paperwork.Options],
	} {
		strictDecoders[id] = dec
	}
	toolVars[horizon.ModuleID] = []string{"title", "bpm", "key", "seconds", "bars"}
	toolVars[overprint.ModuleID] = []string{"title", "bpm", "key", "seconds", "story"}
	toolVars[jam.ModuleID] = []string{"title", "bpm", "seconds"}
	toolVars[cabinet.ModuleID] = []string{"title", "seconds", "effect"}
	toolVars[loopkit.ModuleID] = []string{"title", "bpm", "key", "count"}
	toolVars[livingpage.ModuleID] = []string{"title", "size_mb"}
	toolVars[paperwork.ModuleID] = []string{"title", "pages"}
}

func TestMusicWorkflows(t *testing.T) {
	tpls := musicTemplates()
	if len(tpls) < 12 {
		t.Fatalf("%d music workflows, want at least 12", len(tpls))
	}
	if tpls[0].ID != TplEDMRemix || tpls[1].ID != TplPopBanger {
		t.Fatal("the two starters come first")
	}
	names := map[string]bool{}
	for _, tpl := range tpls {
		if names[tpl.Pipeline.Name] {
			t.Errorf("two workflows are called %q", tpl.Pipeline.Name)
		}
		names[tpl.Pipeline.Name] = true
		// every workflow says roughly how long it takes
		if !strings.Contains(tpl.Blurb, "minute") {
			t.Errorf("%s: the blurb doesn't say how long it takes", tpl.ID)
		}
		// nothing runs on its own
		if tpl.Pipeline.Watch.Enabled || tpl.Pipeline.Schedule.Enabled {
			t.Errorf("%s: watch folders and schedules start off", tpl.ID)
		}
		if g := template(t, tpl.ID).Group; g != core.TemplateGroupCool {
			t.Errorf("%s is in %q", tpl.ID, g)
		}
	}
	letter := template(t, TplSlowLetter).Pipeline
	if len(letter.Params) != 2 || len(letter.Steps[len(letter.Steps)-1].Binds) != 2 {
		t.Errorf("slow letter must ask who it is for and what to say: %+v", letter.Params)
	}
}

// The two starters must not be the same build with another name.
func TestStartersArrangeDifferently(t *testing.T) {
	form := func(id string) string {
		var o horizon.Options
		for _, s := range template(t, id).Pipeline.Steps {
			if s.Type == horizon.ModuleID {
				if err := json.Unmarshal([]byte(s.OptionsJSON), &o); err != nil {
					t.Fatal(err)
				}
			}
		}
		return o.Form
	}
	if a, b := form(TplEDMRemix), form(TplPopBanger); a != "edm" || b != "pop" {
		t.Errorf("forms = %q, %q", a, b)
	}
}
