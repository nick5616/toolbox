package picks

import (
	"context"
	"encoding/json"
	"fmt"

	"toolbox/core"
	"toolbox/core/projectdocs"
)

// Service is Picks' Wails service.
type Service struct {
	jobs *core.Jobs
	m    *Module
}

// NewService builds the service.
func NewService(jobs *core.Jobs, m *Module) *Service {
	m.jobs = jobs
	return &Service{jobs: jobs, m: m}
}

// Sessions lists the picks sessions, most recent first.
func (s *Service) Sessions() ([]core.ProjectInfo, error) { return s.m.docs.List(context.Background()) }

// Create makes a session over the pictures (Target N) and starts its
// analysis job. Pictures that aren't images are left out.
func (s *Service) Create(name string, inputs []string, target int) (core.ProjectInfo, error) {
	return s.m.create(context.Background(), name, inputs, target, nil, s.jobs)
}

func (m *Module) create(ctx context.Context, name string, inputs []string, target int, link *PipelineLink, jobs *core.Jobs) (core.ProjectInfo, error) {
	paths := make([]string, 0, len(inputs))
	for _, p := range inputs {
		if core.ValidateFileInputs([]string{p}, Accepts()) == nil {
			paths = append(paths, p)
		}
	}
	if target == 0 {
		target = DefaultTarget
	}
	doc := NewDoc(name, paths, target)
	doc.Link = link
	// Rankings persist: what earlier sessions ranked of these pictures carries in.
	doc.Known = m.knownFor(ctx, doc.Items)
	if err := doc.Validate(); err != nil {
		return core.ProjectInfo{}, err
	}
	info, err := m.docs.Create(ctx, doc.Name, doc)
	if err != nil {
		return core.ProjectInfo{}, err
	}
	if jobs != nil {
		m.claimAnalysis(info.ID)
		if _, err := submitAnalyze(ctx, jobs, info.ID, false); err != nil {
			return info, err
		}
	}
	return info, nil
}

func submitAnalyze(ctx context.Context, jobs *core.Jobs, id string, regroup bool) (core.Job, error) {
	raw, err := json.Marshal(AnalyzeOptions{ProjectID: id, Regroup: regroup})
	if err != nil {
		return core.Job{}, fmt.Errorf("marshal analysis options: %w", err)
	}
	js, err := jobs.Submit(ctx, AnalyzeModuleID, []string{}, string(raw))
	if err != nil {
		return core.Job{}, err
	}
	if len(js) == 0 {
		return core.Job{}, core.Errorf(core.CodeInternal, "The analysis didn't start")
	}
	return js[0], nil
}

// Load returns a session's document.
func (s *Service) Load(id string) (Doc, error) {
	d, err := projectdocs.Get[Doc](context.Background(), s.m.docs, id)
	if err != nil {
		return Doc{}, err
	}
	d.Normalize()
	// A session that was never analysed (the app quit mid-analysis, or the
	// session was made outside the app) gets its analysis once per run.
	if d.Analyzed == 0 && s.jobs != nil && s.m.claimAnalysis(id) {
		_, _ = submitAnalyze(context.Background(), s.jobs, id, false)
	}
	return d, nil
}

// claimAnalysis reports whether this run hasn't submitted id's analysis yet,
// and marks it submitted.
func (m *Module) claimAnalysis(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.analysed == nil {
		m.analysed = map[string]bool{}
	}
	if m.analysed[id] {
		return false
	}
	m.analysed[id] = true
	return true
}

// Save stores the user's changes. Analysis fields (quality, faces, sizes,
// groups, Signals, Analyzed) are kept from the stored document when it was
// analysed more recently than doc (the analysis job may finish while the
// user works).
func (s *Service) Save(id string, doc Doc) (core.ProjectInfo, error) {
	return s.m.save(context.Background(), id, doc)
}

// Rename renames a session.
func (s *Service) Rename(id, name string) (core.ProjectInfo, error) {
	name = projectdocs.CleanName(name)
	_, info, err := s.m.update(context.Background(), id, func(d *Doc) error {
		d.Name = name
		return nil
	})
	return info, err
}

// Delete deletes a session (never the pictures).
func (s *Service) Delete(id string) error {
	warmerFor(s.m).stop(id) // a warm-up of a deleted session stops
	return s.m.docs.Delete(context.Background(), id)
}

// Regroup recomputes the groups (quality is kept).
func (s *Service) Regroup(id string) (core.Job, error) {
	return submitAnalyze(context.Background(), s.jobs, id, true)
}

// Suggest marks a suggested start (StateSuggested) and returns the document;
// picks and rejects are never changed.
func (s *Service) Suggest(id string) (Doc, error) {
	d, _, err := s.m.update(context.Background(), id, func(d *Doc) error {
		suggest(d)
		return nil
	})
	return d, err
}

// PairResult is the next narrow question (OK false: nothing to ask, the
// session has Target pictures or fewer picked).
type PairResult struct {
	A      int  `json:"a"` // item indexes, a first in shooting order
	B      int  `json:"b"`
	OK     bool `json:"ok"`
	Picked int  `json:"picked"`
	Target int  `json:"target"`
}

// NextPair returns the next "Which one?" question.
func (s *Service) NextPair(id string) (PairResult, error) {
	d, err := s.Load(id)
	if err != nil {
		return PairResult{}, err
	}
	a, b, ok := NextPair(d)
	return PairResult{A: a, B: b, OK: ok, Picked: len(d.Picked()), Target: d.Target}, nil
}

// Choose answers a narrow question: winner (a or b) stays, the other becomes
// not-this. It returns the updated document.
func (s *Service) Choose(id string, a, b, winner int) (Doc, error) {
	d, _, err := s.m.update(context.Background(), id, func(d *Doc) error { return ApplyRound(d, a, b, winner) })
	return d, err
}

// Undo takes back the last narrow answer and returns the document.
func (s *Service) Undo(id string) (Doc, error) {
	d, _, err := s.m.update(context.Background(), id, func(d *Doc) error {
		if !UndoRound(d) {
			return core.ValidationError("Nothing to undo", nil)
		}
		return nil
	})
	return d, err
}

// Export starts an export job.
func (s *Service) Export(opts ExportOptions) (core.Job, error) {
	raw, err := json.Marshal(opts)
	if err != nil {
		return core.Job{}, fmt.Errorf("marshal export options: %w", err)
	}
	js, err := s.jobs.Submit(context.Background(), ModuleID, []string{}, string(raw))
	if err != nil {
		return core.Job{}, err
	}
	if len(js) == 0 {
		return core.Job{}, core.Errorf(core.CodeInternal, "The export didn't start")
	}
	return js[0], nil
}

// ListText is picks.txt's content for Copy.
func (s *Service) ListText(id string) (string, error) {
	d, err := s.Load(id)
	if err != nil {
		return "", err
	}
	return listText(d), nil
}

// DefaultExport returns the export defaults.
func (s *Service) DefaultExport() ExportOptions { return DefaultExportOptions() }

// ExportShape exists so the binding generator emits ExportResult.
func (s *Service) ExportShape() ExportResult { return ExportResult{} }

// StepShape returns the pipeline step options (bindings only).
func (s *Service) StepShape() StepOptions { return DefaultStepOptions() }
