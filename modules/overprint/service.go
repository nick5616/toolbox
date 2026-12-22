package overprint

import (
	"context"
	"encoding/json"

	"toolbox/core"
	"toolbox/core/projectdocs"
)

// summarize counts a document's items and its missing files.
func summarize(data string) (items, missing int) {
	var d Document
	if json.Unmarshal([]byte(data), &d) != nil {
		return 0, 0
	}
	var paths []string
	for _, g := range d.Groups {
		for _, t := range g.Tracks {
			paths = append(paths, t.Path)
		}
	}
	for _, s := range d.Sounds {
		paths = append(paths, s.Path)
	}
	return len(d.Groups), projectdocs.MissingPaths(paths...)
}

// Service is Overprint's typed Wails service. Packages add methods in their
// own files (service_<name>.go).
type Service struct{ m *Module }

// NewService builds the service.
func NewService(m *Module) *Service { return &Service{m: m} }

// Defaults are a new step's options.
func (s *Service) Defaults() Options { return DefaultOptions() }

// Enqueue runs the "Pull a print" job on files.
func (s *Service) Enqueue(inputs []string, opts Options) ([]core.Job, error) {
	raw, err := json.Marshal(opts)
	if err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't read the options")
	}
	return s.m.cfg.Jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
}

// List returns the projects, most recently updated first.
func (s *Service) List() ([]core.ProjectInfo, error) { return s.m.docs.List(context.Background()) }

// Get returns a project's document.
func (s *Service) Get(id string) (Document, error) {
	return projectdocs.Get[Document](context.Background(), s.m.docs, id)
}

// NewDocument is an empty document.
func (s *Service) NewDocument() Document { return NewDocument() }

// Create stores a new project.
func (s *Service) Create(name string, doc Document) (core.ProjectInfo, error) {
	return s.m.docs.Create(context.Background(), name, doc)
}

// Save replaces a project's name and document.
func (s *Service) Save(id, name string, doc Document) (core.ProjectInfo, error) {
	return s.m.docs.Save(context.Background(), id, name, doc)
}

// Duplicate copies a project.
func (s *Service) Duplicate(id string) (core.ProjectInfo, error) {
	return s.m.docs.Duplicate(context.Background(), id)
}

// Delete removes a project. The sounds it uses are not touched.
func (s *Service) Delete(id string) error { return s.m.docs.Delete(context.Background(), id) }
