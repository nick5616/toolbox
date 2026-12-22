package horizon

import (
	"context"
	"encoding/json"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/projectdocs"
)

// What the Horizon window calls.

func (m *Module) submit(inputs []string, o Options) ([]core.Job, error) {
	raw, err := json.Marshal(o)
	if err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't read the options")
	}
	return m.cfg.Jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
}

func (m *Module) document(ctx context.Context, id string) (Document, error) {
	return projectdocs.Get[Document](ctx, m.docs, id)
}

// Grow raises the land on the document's active path from its horizon. The
// document is not saved: the window applies the result (and can undo it).
func (s *Service) Grow(d Document, pathID string, seed int64) (GrowResult, error) {
	if len(d.Horizon) == 0 {
		return GrowResult{}, core.ValidationError("Draw a horizon first", nil)
	}
	tracks := map[string]*arrange.Track{}
	if s.m.cfg.Work != nil {
		for _, p := range d.Parts {
			// A part that moved or isn't prepared grows from what the document knows.
			if t, err := s.m.cfg.Work.Tracks().Track(p.Path); err == nil {
				tracks[p.ID] = t
			}
		}
	}
	return Grow(d, tracks, pathID, seed), nil
}
