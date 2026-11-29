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
func NewService(jobs *core.Jobs, m *Module) *Service { return &Service{jobs: jobs, m: m} }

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
	if err := doc.Validate(); err != nil {
		return core.ProjectInfo{}, err
	}
	info, err := m.docs.Create(ctx, doc.Name, doc)
	if err != nil {
		return core.ProjectInfo{}, err
	}
	if jobs != nil {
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
	return d, nil
}

// Save stores the user's changes. Analysis fields (quality, faces, sizes,
// groups, Signals, Analyzed) are kept from the stored document when it was
// analysed more recently than doc (the analysis job may finish while the
// user works).
func (s *Service) Save(id string, doc Doc) (core.ProjectInfo, error) {
	return core.ProjectInfo{}, core.NotImplemented("Save")
}

// Rename renames a session.
func (s *Service) Rename(id, name string) (core.ProjectInfo, error) {
	return core.ProjectInfo{}, core.NotImplemented("Rename")
}

// Delete deletes a session (never the pictures).
func (s *Service) Delete(id string) error { return s.m.docs.Delete(context.Background(), id) }

// Regroup recomputes the groups (quality is kept).
func (s *Service) Regroup(id string) (core.Job, error) {
	return submitAnalyze(context.Background(), s.jobs, id, true)
}

// Suggest marks a suggested start (StateSuggested) and returns the document;
// picks and rejects are never changed.
func (s *Service) Suggest(id string) (Doc, error) {
	return Doc{}, core.NotImplemented("Suggest")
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
	return "", core.NotImplemented("ListText")
}

// DefaultExport returns the export defaults.
func (s *Service) DefaultExport() ExportOptions { return DefaultExportOptions() }

// ExportShape exists so the binding generator emits ExportResult.
func (s *Service) ExportShape() ExportResult { return ExportResult{} }

// StepShape returns the pipeline step options (bindings only).
func (s *Service) StepShape() StepOptions { return DefaultStepOptions() }
