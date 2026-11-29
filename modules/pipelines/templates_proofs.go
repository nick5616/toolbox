package pipelines

import (
	"toolbox/core"
	"toolbox/modules/clipboard"
	"toolbox/modules/picks"
	"toolbox/modules/sheetsplit"
)

// Phase 23: Proofs to picks.
const (
	TplProofsToPicks = "proofs-to-picks"
	proofsEditsVar   = "edits"
)

// proofsToPicks: a contact sheet → its pictures named by caption → you pick N
// in Picks → the list of camera file names on the clipboard. The Watermark
// Remover isn't a step: a PDF sheet's pictures come out without the logo, and
// a burned-in logo is better handled by learning it once in the tool.
func proofsToPicks() core.PipelineTemplate {
	pk := picks.DefaultStepOptions()
	pk.Name = "{pipeline} {date}"
	t := buildTemplate(TplProofsToPicks, "Proofs to picks", "check-check",
		"Split a photographer's contact sheet into its pictures (named by the camera file names under them), choose the ones you want edited in Picks, and get the list on the clipboard to send back.",
		[]string{},
		tstep{id: "split", typ: sheetsplit.ModuleID, opts: sheetsplit.DefaultStepOptions(), keep: true},
		tstep{id: "pick", typ: picks.ModuleID, opts: pk, filter: roles(sheetsplit.RolePicture), keep: true,
			binds: []core.StepBind{{Option: "/target", Var: proofsEditsVar}}},
		tstep{id: "copylist", typ: clipboard.ModuleID, opts: clipboard.StepOptions{Text: "{list}"}, filter: roles(picks.RoleList)},
	)
	t.Pipeline.Params = []core.PipelineParam{
		{Name: proofsEditsVar, Label: "How many edits?", Type: core.ValueNumber, Default: "20", Choices: []string{}},
	}
	return t
}
