package pipelines

import (
	"toolbox/core"
	"toolbox/modules/foundry"
)

// Phase 26: Foundry.
const TplFeatureInbox = "feature-inbox"

// featureInbox: drop a markdown request into a folder → Foundry queues it,
// then the run waits until you've approved the spec and your check (the
// items are "ready") → the ready items deploy. Nothing is approved for you.
// The watch folder and the project ship empty and the watch is off, so the
// step editors ask for them.
func featureInbox() core.PipelineTemplate {
	q := foundry.DefaultOptions()
	q.WaitUntil = foundry.WaitReady
	return buildTemplate(TplFeatureInbox, "Feature inbox", "hexagon",
		"Watch a folder for feature requests written in Markdown. Each one is queued in Foundry, the run waits until you've approved it, then the ready items are deployed. Pick the folder and the project, then turn the watch on.",
		[]string{},
		tstep{id: "queue", typ: foundry.ModuleID, from: "input", opts: q, keep: true},
		tstep{id: "deploy", typ: foundry.DeployModuleID, from: "none", opts: foundry.DeployOptions{}, keep: true},
	)
}
