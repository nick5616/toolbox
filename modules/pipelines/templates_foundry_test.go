package pipelines

import (
	"encoding/json"
	"testing"

	"toolbox/core"
	"toolbox/modules/foundry"
)

func TestFeatureInbox(t *testing.T) {
	tpl := template(t, TplFeatureInbox)
	p := tpl.Pipeline
	if len(p.Steps) != 2 || p.Steps[0].Type != foundry.ModuleID || p.Steps[0].From != "input" ||
		p.Steps[1].Type != foundry.DeployModuleID || p.Steps[1].From != "none" {
		t.Fatalf("steps %+v", p.Steps)
	}
	if p.Watch.Enabled || p.Watch.Folder != "" {
		t.Errorf("the watch ships off and empty: %+v", p.Watch)
	}
	if tpl.Group != core.TemplateGroupPractical {
		t.Errorf("group %q", tpl.Group)
	}
	var q foundry.JobOptions
	if err := json.Unmarshal([]byte(p.Steps[0].OptionsJSON), &q); err != nil {
		t.Fatal(err)
	}
	if q.Project != "" || q.WaitUntil != foundry.WaitReady || q.Split != foundry.SplitFile {
		t.Errorf("queue options %+v", q)
	}
	var d foundry.DeployOptions
	if err := json.Unmarshal([]byte(p.Steps[1].OptionsJSON), &d); err != nil || d.Project != "" {
		t.Errorf("deploy options %+v %v", d, err)
	}
}
