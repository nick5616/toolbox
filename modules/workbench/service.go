package workbench

import (
	"context"

	"toolbox/core"
)

// Service is the bound Workbench service. Every change returns the project as
// it now stands, so the UI never merges.
type Service struct{ m *Module }

// NewService builds the service.
func NewService(m *Module) *Service { return &Service{m: m} }

func (s *Service) ctx() context.Context { return context.Background() }

// Projects lists every project as a card.
func (s *Service) Projects() ([]Card, error) { return s.m.List(s.ctx()) }

// NextActions lists the first open action of each active project (the widget).
func (s *Service) NextActions(limit int) ([]NextAction, error) {
	return s.m.NextActions(s.ctx(), limit)
}

// Create makes a project and its note in Notes/Projects.
func (s *Service) Create(name, goal string) (Project, error) { return s.m.Create(s.ctx(), name, goal) }

// Open reads a project.
func (s *Service) Open(id string) (Project, error) { return s.m.Get(s.ctx(), id) }

// Rename renames a project.
func (s *Service) Rename(id, name string) (Project, error) { return s.m.Rename(s.ctx(), id, name) }

// Delete deletes a project (its note stays in the Library).
func (s *Service) Delete(id string) error { return s.m.Delete(s.ctx(), id) }

// SetStatus sets Idea, Active, Paused or Done.
func (s *Service) SetStatus(id string, status Status) (Project, error) {
	return s.m.SetStatus(s.ctx(), id, status)
}

// SetGoal sets the goal line.
func (s *Service) SetGoal(id, goal string) (Project, error) { return s.m.SetGoal(s.ctx(), id, goal) }

// AddAction adds a next action.
func (s *Service) AddAction(id, text string) (Project, error) {
	return s.m.AddAction(s.ctx(), id, text)
}

// EditAction rewrites an action.
func (s *Service) EditAction(id, actionID, text string) (Project, error) {
	return s.m.EditAction(s.ctx(), id, actionID, text)
}

// SetActionsDone checks or unchecks actions (one or many).
func (s *Service) SetActionsDone(id string, actionIDs []string, done bool) (Project, error) {
	return s.m.SetActionsDone(s.ctx(), id, actionIDs, done)
}

// RemoveActions deletes actions.
func (s *Service) RemoveActions(id string, actionIDs []string) (Project, error) {
	return s.m.RemoveActions(s.ctx(), id, actionIDs)
}

// ClearDone removes the checked actions.
func (s *Service) ClearDone(id string) (Project, error) { return s.m.ClearDone(s.ctx(), id) }

// MoveAction reorders an action ("" before = last).
func (s *Service) MoveAction(id, actionID, before string) (Project, error) {
	return s.m.MoveAction(s.ctx(), id, actionID, before)
}

// AddLog appends a dated entry to the project's note.
func (s *Service) AddLog(id, text string, files []string) (Project, error) {
	return s.m.AddLog(s.ctx(), id, text, files)
}

// Log reads the project's log, newest first.
func (s *Service) Log(id string) ([]LogEntry, error) { return s.m.Log(s.ctx(), id) }

// AddFiles attaches files by reference.
func (s *Service) AddFiles(id string, paths []string) (Project, error) {
	return s.m.AddFiles(s.ctx(), id, paths)
}

// RemoveFiles detaches files.
func (s *Service) RemoveFiles(id string, paths []string) (Project, error) {
	return s.m.RemoveFiles(s.ctx(), id, paths)
}

// AddPictures puts pictures on the progress wall.
func (s *Service) AddPictures(id string, paths []string) (Project, error) {
	return s.m.AddPictures(s.ctx(), id, paths)
}

// SetCaption captions a wall picture.
func (s *Service) SetCaption(id, pictureID, caption string) (Project, error) {
	return s.m.SetCaption(s.ctx(), id, pictureID, caption)
}

// RemovePictures takes pictures off the wall.
func (s *Service) RemovePictures(id string, pictureIDs []string) (Project, error) {
	return s.m.RemovePictures(s.ctx(), id, pictureIDs)
}

// StartTimer starts the project's timer.
func (s *Service) StartTimer(id string) (Project, error) { return s.m.StartTimer(s.ctx(), id) }

// StopTimer stops the timer and records the session.
func (s *Service) StopTimer(id, note string) (Project, error) {
	return s.m.StopTimer(s.ctx(), id, note)
}

// AddSession records minutes worked, ending now.
func (s *Service) AddSession(id string, minutes int, note string) (Project, error) {
	return s.m.AddSession(s.ctx(), id, minutes, note)
}

// RecordFocus notes a Focus session started for the project.
func (s *Service) RecordFocus(id, focusID string, startedAt, endsAt int64) (Project, error) {
	return s.m.RecordFocus(s.ctx(), id, focusID, startedAt, endsAt)
}

// EndSession ends a running session now.
func (s *Service) EndSession(id, sessionID string) (Project, error) {
	return s.m.EndSession(s.ctx(), id, sessionID)
}

// RemoveSession deletes a session.
func (s *Service) RemoveSession(id, sessionID string) (Project, error) {
	return s.m.RemoveSession(s.ctx(), id, sessionID)
}

// AddMetric defines a number to track.
func (s *Service) AddMetric(id, name, unit string) (Project, error) {
	return s.m.AddMetric(s.ctx(), id, name, unit)
}

// RemoveMetric stops tracking a number.
func (s *Service) RemoveMetric(id, metricID string) (Project, error) {
	return s.m.RemoveMetric(s.ctx(), id, metricID)
}

// AddPoint records a reading (at 0 = now).
func (s *Service) AddPoint(id, metricID string, value float64, at int64) (Project, error) {
	return s.m.AddPoint(s.ctx(), id, metricID, value, at)
}

// RemovePoint deletes a reading.
func (s *Service) RemovePoint(id, metricID string, at int64) (Project, error) {
	return s.m.RemovePoint(s.ctx(), id, metricID, at)
}

// TimelapseDefaults are the timelapse dialog's starting options.
func (s *Service) TimelapseDefaults() TimelapseOptions { return DefaultTimelapseOptions() }

// MakeTimelapse submits a timelapse job over the wall.
func (s *Service) MakeTimelapse(id string, o TimelapseOptions) ([]core.Job, error) {
	return s.m.MakeTimelapse(s.ctx(), id, o)
}

// StepShape exposes the pipeline step's option type to the bindings.
func (s *Service) StepShape() StepOptions { return DefaultStepOptions() }
