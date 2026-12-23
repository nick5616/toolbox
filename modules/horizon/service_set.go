package horizon

import (
	"path/filepath"

	"toolbox/core/arrange/als"
)

// The Ableton Live Set writer (experimental). It needs a set saved from the
// person's own Live 12 as a template, remembered once.

// SetTemplate is the remembered template.
type SetTemplate struct {
	Creator string `json:"creator"` // "" = none chosen
	Problem string `json:"problem"` // why the remembered one can't be used
}

// AbletonTemplate says what set will be filled.
func (s *Service) AbletonTemplate() SetTemplate {
	t, err := als.LoadTemplate(s.m.cfg.StateDir)
	switch {
	case err != nil:
		return SetTemplate{Problem: err.Error()}
	case t == nil:
		return SetTemplate{}
	}
	return SetTemplate{Creator: t.Creator}
}

// ChooseAbletonTemplate checks a set and remembers a copy of it.
func (s *Service) ChooseAbletonTemplate(path string) (SetTemplate, error) {
	t, err := als.SaveTemplate(s.m.cfg.StateDir, filepath.Clean(path))
	if err != nil {
		return s.AbletonTemplate(), err
	}
	return SetTemplate{Creator: t.Creator}, nil
}
