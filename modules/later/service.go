package later

import "context"

// Service is the bound Later service.
type Service struct{ m *Module }

// NewService builds the service.
func NewService(m *Module) *Service { return &Service{m: m} }

func (s *Service) ctx() context.Context { return context.Background() }

// Items lists the queue, most recently touched first.
func (s *Service) Items() ([]Item, error) { return s.m.Items(s.ctx()) }

// Add queues links, files or notes.
func (s *Service) Add(items []NewItem) (AddResult, error) { return s.m.Add(s.ctx(), items) }

// AddLinks queues links (one per entry).
func (s *Service) AddLinks(urls []string) (AddResult, error) {
	items := make([]NewItem, 0, len(urls))
	for _, u := range urls {
		items = append(items, NewItem{URL: u})
	}
	return s.m.Add(s.ctx(), items)
}

// AddFiles queues files (one per path).
func (s *Service) AddFiles(paths []string) (AddResult, error) {
	items := make([]NewItem, 0, len(paths))
	for _, p := range paths {
		items = append(items, NewItem{Path: p})
	}
	return s.m.Add(s.ctx(), items)
}

// SetState moves items to "todo", "doing" or "done".
func (s *Service) SetState(ids []string, state string) ([]Item, error) {
	return s.m.SetState(s.ctx(), ids, state)
}

// Snooze hides items until a time in Unix ms (0 = bring them back).
func (s *Service) Snooze(ids []string, until int64) ([]Item, error) {
	return s.m.Snooze(s.ctx(), ids, until)
}

// SetNote saves the note on an item.
func (s *Service) SetNote(id, note string) (Item, error) { return s.m.SetNote(s.ctx(), id, note) }

// SetTitle renames an item.
func (s *Service) SetTitle(id, title string) (Item, error) {
	return s.m.SetTitle(s.ctx(), id, title)
}

// SetProject links items to a Workbench project ("" = none).
func (s *Service) SetProject(ids []string, project string) ([]Item, error) {
	return s.m.SetProject(s.ctx(), ids, project)
}

// SetPosition remembers how far into a video or audio file the user got.
func (s *Service) SetPosition(id string, ms int64) (Item, error) {
	return s.m.SetPosition(s.ctx(), id, ms)
}

// Remove deletes items.
func (s *Service) Remove(ids []string) error { return s.m.Remove(s.ctx(), ids) }

// ClearDone removes the done items and returns how many.
func (s *Service) ClearDone() (int, error) { return s.m.ClearDone(s.ctx()) }

// Continue is the item in progress (the widget); null = nothing in progress.
func (s *Service) Continue() (*Item, error) { return s.m.Continue(s.ctx()) }

// Wake clears the snooze of items whose time has come and returns them.
func (s *Service) Wake() ([]Item, error) { return s.m.Wake(s.ctx()) }

// Follow attaches the output of an archive or download job to the item when
// the job finishes.
func (s *Service) Follow(itemID, jobID string) error { return s.m.Follow(itemID, jobID) }

// StepShape exposes the pipeline step's option type to the bindings.
func (s *Service) StepShape() StepOptions { return DefaultStepOptions() }
