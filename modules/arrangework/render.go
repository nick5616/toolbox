package arrangework

import (
	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/core/arrange/render"
)

// PlanResult is a piece as the mixer plays it.
type PlanResult struct {
	Plan  arrange.SoundPlan `json:"plan"`
	Lanes []render.Lane     `json:"lanes"`
	// Notes are plain sentences about what couldn't be done as asked; Missing
	// are files whose Bloom stages need growing first (Bloom).
	Notes   []string `json:"notes"`
	Missing []string `json:"missing"`
}

// RenderInput gathers a score's cached tracks and stages. Tools use it to plan
// (render.Build) and to export (export.Run).
func (m *Module) RenderInput(score arrange.Score) render.Input {
	in := export.Input(m.Cfg.CacheDir, score, m.warped(score))
	in.Saved = m.Cfg.Saved
	return in
}

// Plan lays a score out for the mixer.
func (m *Module) Plan(score arrange.Score, dry bool) (PlanResult, error) {
	in := m.RenderInput(score)
	in.Dry = dry
	res, err := render.Build(in)
	if err != nil {
		return PlanResult{}, err
	}
	out := PlanResult{Plan: res.Plan, Lanes: res.Lanes, Notes: res.Notes, Missing: res.Missing}
	if out.Lanes == nil {
		out.Lanes = []render.Lane{}
	}
	if out.Notes == nil {
		out.Notes = []string{}
	}
	if out.Missing == nil {
		out.Missing = []string{}
	}
	return out, nil
}
