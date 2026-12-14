package workbench

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"

	"toolbox/core"
	"toolbox/core/projectdocs"
)

// Project is a project as the UI opens it.
type Project struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Doc       Doc      `json:"doc"`
	NotePath  string   `json:"notePath"` // the log's file ("" until it exists)
	TotalMs   int64    `json:"totalMs"`  // time worked
	Stalled   bool     `json:"stalled"`
	Missing   []string `json:"missing"` // attached files and wall pictures that are gone
	CreatedAt int64    `json:"createdAt"`
	UpdatedAt int64    `json:"updatedAt"`
}

// Card is a project on the wall of cards.
type Card struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Status      Status    `json:"status"`
	Goal        string    `json:"goal"`
	Cover       string    `json:"cover"` // the newest wall picture ("" = none)
	OpenActions int       `json:"openActions"`
	DoneActions int       `json:"doneActions"`
	NextAction  string    `json:"nextAction"` // the first open action
	TotalMs     int64     `json:"totalMs"`
	Running     bool      `json:"running"` // a timer or Focus session is running
	LastLogAt   int64     `json:"lastLogAt"`
	Stalled     bool      `json:"stalled"`
	Spark       []float64 `json:"spark"` // the first metric's latest readings
	UpdatedAt   int64     `json:"updatedAt"`
}

// NextAction is one open action across projects (the Next actions widget).
type NextAction struct {
	ProjectID   string `json:"projectId"`
	ProjectName string `json:"projectName"`
	ActionID    string `json:"actionId"`
	Text        string `json:"text"`
}

func (m *Module) view(p storedProject, d Doc) Project {
	now := m.nowMs()
	v := Project{
		ID: p.ID, Name: p.Name, Doc: d, TotalMs: d.TotalMillis(now), Stalled: d.Stalled(p.CreatedAt, now),
		Missing: []string{}, CreatedAt: p.CreatedAt, UpdatedAt: p.UpdatedAt,
	}
	for _, f := range d.Files {
		if !exists(f.Path) {
			v.Missing = append(v.Missing, f.Path)
		}
	}
	for _, w := range d.Wall {
		if !exists(w.Path) {
			v.Missing = append(v.Missing, w.Path)
		}
	}
	if abs, err := m.notePath(d.NoteFile); err == nil && exists(abs) {
		v.NotePath = abs
	}
	return v
}

type storedProject = core.StoredProject

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func (m *Module) card(p storedProject, d Doc) Card {
	now := m.nowMs()
	c := Card{
		ID: p.ID, Name: p.Name, Status: d.Status, Goal: d.Goal, OpenActions: d.OpenActions(),
		TotalMs: d.TotalMillis(now), Running: d.TimerStartedAt > 0, LastLogAt: d.LastLogAt,
		Stalled: d.Stalled(p.CreatedAt, now), Spark: []float64{}, UpdatedAt: p.UpdatedAt,
	}
	c.DoneActions = len(d.Actions) - c.OpenActions
	for _, a := range d.Actions {
		if !a.Done {
			c.NextAction = a.Text
			break
		}
	}
	for _, s := range d.Sessions {
		if s.Running(now) {
			c.Running = true
		}
	}
	var newest int64 = -1
	for _, w := range d.Wall {
		if w.At >= newest {
			newest, c.Cover = w.At, w.Path
		}
	}
	if len(d.Metrics) > 0 {
		pts := d.Metrics[0].Points
		if len(pts) > 24 {
			pts = pts[len(pts)-24:]
		}
		for _, p := range pts {
			c.Spark = append(c.Spark, p.Value)
		}
	}
	return c
}

func (m *Module) load(ctx context.Context, id string) (storedProject, Doc, error) {
	p, err := m.docs.Load(ctx, id)
	if err != nil {
		return p, Doc{}, err
	}
	d, ok := decodeDoc(p.Data)
	if !ok {
		return p, d, core.Errorf(core.CodeInternal, "This project's data couldn't be read")
	}
	return p, d, nil
}

// update loads a project, applies fn, saves and returns it.
func (m *Module) update(ctx context.Context, id string, fn func(d *Doc, now int64) error) (Project, error) {
	return m.updateNamed(ctx, id, func(d *Doc, _ string, now int64) error { return fn(d, now) })
}

// updateNamed is update for a change that needs the project's name.
func (m *Module) updateNamed(ctx context.Context, id string, fn func(d *Doc, name string, now int64) error) (Project, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	p, d, err := m.load(ctx, id)
	if err != nil {
		return Project{}, err
	}
	if err := fn(&d, p.Name, m.nowMs()); err != nil {
		return Project{}, err
	}
	d.normalize()
	info, err := m.docs.Save(ctx, id, p.Name, d)
	if err != nil {
		return Project{}, err
	}
	p.UpdatedAt = info.UpdatedAt
	return m.view(p, d), nil
}

// List returns every project as a card, most recently updated first.
func (m *Module) List(ctx context.Context) ([]Card, error) {
	ps, err := m.d.Store.ListProjects(ctx, core.ProjectWorkbench)
	if err != nil {
		return nil, err
	}
	out := make([]Card, 0, len(ps))
	for _, p := range ps {
		d, ok := decodeDoc(p.Data)
		if !ok {
			continue
		}
		out = append(out, m.card(p, d))
	}
	return out, nil
}

// Create makes a project and its note.
func (m *Module) Create(ctx context.Context, name, goal string) (Project, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	name = projectdocs.CleanName(name)
	goal = clip(goal, MaxGoalLen)
	d := NewDoc(goal)
	taken, err := m.takenNotes(ctx)
	if err != nil {
		return Project{}, err
	}
	if rel, err := m.pickNoteFile(name, taken); err == nil {
		d.NoteFile = rel
		if abs, err := m.notePath(rel); err == nil {
			head := "# " + name + "\n\n"
			if goal != "" {
				head += escapeHeadings(goal) + "\n\n"
			}
			if err := writeAtomic(abs, []byte(head)); err != nil {
				d.NoteFile = ""
			}
		}
	}
	info, err := m.docs.Create(ctx, name, d)
	if err != nil {
		return Project{}, err
	}
	p, err := m.docs.Load(ctx, info.ID)
	if err != nil {
		return Project{}, err
	}
	return m.view(p, d), nil
}

func (m *Module) takenNotes(ctx context.Context) (map[string]bool, error) {
	ps, err := m.d.Store.ListProjects(ctx, core.ProjectWorkbench)
	if err != nil {
		return nil, err
	}
	taken := map[string]bool{}
	for _, p := range ps {
		if d, ok := decodeDoc(p.Data); ok && d.NoteFile != "" {
			taken[strings.ToLower(d.NoteFile)] = true
		}
	}
	return taken, nil
}

// Get opens a project.
func (m *Module) Get(ctx context.Context, id string) (Project, error) {
	p, d, err := m.load(ctx, id)
	if err != nil {
		return Project{}, err
	}
	return m.view(p, d), nil
}

// Rename changes a project's name (its note file keeps its name).
func (m *Module) Rename(ctx context.Context, id, name string) (Project, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	p, d, err := m.load(ctx, id)
	if err != nil {
		return Project{}, err
	}
	p.Name = projectdocs.CleanName(name)
	info, err := m.docs.Save(ctx, id, p.Name, d)
	if err != nil {
		return Project{}, err
	}
	p.UpdatedAt = info.UpdatedAt
	return m.view(p, d), nil
}

// Delete removes the project. Its note stays in the Library: it's the user's
// writing, and Notebook owns it.
func (m *Module) Delete(ctx context.Context, id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.docs.Delete(ctx, id)
}

func clip(s string, n int) string {
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) > n {
		return string([]rune(s)[:n])
	}
	return s
}

func oneLine(s string, n int) string { return clip(strings.Join(strings.Fields(s), " "), n) }

// SetStatus moves a project between Idea, Active, Paused and Done.
func (m *Module) SetStatus(ctx context.Context, id string, s Status) (Project, error) {
	if !s.valid() {
		return Project{}, core.ValidationError("That isn't a status", map[string]string{"status": "Choose Idea, Active, Paused or Done"})
	}
	return m.update(ctx, id, func(d *Doc, _ int64) error { d.Status = s; return nil })
}

// SetGoal changes the goal line.
func (m *Module) SetGoal(ctx context.Context, id, goal string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, _ int64) error { d.Goal = oneLine(goal, MaxGoalLen); return nil })
}

// ---- next actions ----

// AddAction appends an action to the checklist.
func (m *Module) AddAction(ctx context.Context, id, text string) (Project, error) {
	text = oneLine(text, MaxTextLen)
	if text == "" {
		return Project{}, core.ValidationError("Write what the next action is", map[string]string{"text": "Required"})
	}
	return m.update(ctx, id, func(d *Doc, now int64) error {
		if len(d.Actions) >= MaxActions {
			return core.ValidationError(fmt.Sprintf("A project holds up to %d actions", MaxActions), nil).WithHint("Clear the done ones first")
		}
		d.Actions = append(d.Actions, Action{ID: core.NewID(), Text: text, CreatedAt: now})
		return nil
	})
}

// EditAction rewrites an action's text.
func (m *Module) EditAction(ctx context.Context, id, actionID, text string) (Project, error) {
	text = oneLine(text, MaxTextLen)
	if text == "" {
		return Project{}, core.ValidationError("An action needs some text", nil)
	}
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		i := slices.IndexFunc(d.Actions, func(a Action) bool { return a.ID == actionID })
		if i < 0 {
			return core.Errorf(core.CodeNotFound, "That action is gone")
		}
		d.Actions[i].Text = text
		return nil
	})
}

// SetActionsDone checks or unchecks many actions at once.
func (m *Module) SetActionsDone(ctx context.Context, id string, actionIDs []string, done bool) (Project, error) {
	return m.update(ctx, id, func(d *Doc, now int64) error {
		for i := range d.Actions {
			if !slices.Contains(actionIDs, d.Actions[i].ID) {
				continue
			}
			if d.Actions[i].Done != done {
				d.Actions[i].Done = done
				d.Actions[i].DoneAt = 0
				if done {
					d.Actions[i].DoneAt = now
				}
			}
		}
		return nil
	})
}

// RemoveActions deletes actions.
func (m *Module) RemoveActions(ctx context.Context, id string, actionIDs []string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		d.Actions = slices.DeleteFunc(d.Actions, func(a Action) bool { return slices.Contains(actionIDs, a.ID) })
		return nil
	})
}

// ClearDone removes every checked action.
func (m *Module) ClearDone(ctx context.Context, id string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		d.Actions = slices.DeleteFunc(d.Actions, func(a Action) bool { return a.Done })
		return nil
	})
}

// MoveAction puts an action before another (or last, when before is "").
func (m *Module) MoveAction(ctx context.Context, id, actionID, before string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		i := slices.IndexFunc(d.Actions, func(a Action) bool { return a.ID == actionID })
		if i < 0 {
			return core.Errorf(core.CodeNotFound, "That action is gone")
		}
		a := d.Actions[i]
		d.Actions = slices.Delete(d.Actions, i, i+1)
		j := slices.IndexFunc(d.Actions, func(x Action) bool { return x.ID == before })
		if j < 0 {
			j = len(d.Actions)
		}
		d.Actions = slices.Insert(d.Actions, j, a)
		return nil
	})
}

// NextActions lists the first open actions of the active projects, newest
// projects first, at most limit in all.
func (m *Module) NextActions(ctx context.Context, limit int) ([]NextAction, error) {
	ps, err := m.d.Store.ListProjects(ctx, core.ProjectWorkbench)
	if err != nil {
		return nil, err
	}
	out := []NextAction{}
	for _, p := range ps {
		d, ok := decodeDoc(p.Data)
		if !ok || d.Status != StatusActive {
			continue
		}
		for _, a := range d.Actions {
			if a.Done {
				continue
			}
			out = append(out, NextAction{ProjectID: p.ID, ProjectName: p.Name, ActionID: a.ID, Text: a.Text})
			break
		}
		if limit > 0 && len(out) >= limit {
			break
		}
	}
	return out, nil
}

// ---- the log ----

// AddLog appends a dated entry to the project's note and attaches any files
// listed (by reference, to the Files section too).
func (m *Module) AddLog(ctx context.Context, id, text string, files []string) (Project, error) {
	text = strings.TrimSpace(text)
	if utf8.RuneCountInString(text) > MaxLogLen {
		return Project{}, core.ValidationError(fmt.Sprintf("A log entry can be up to %d characters", MaxLogLen), nil)
	}
	if text == "" && len(files) == 0 {
		return Project{}, core.ValidationError("Write something for the log", map[string]string{"text": "Required"})
	}
	return m.updateNamed(ctx, id, func(d *Doc, name string, _ int64) error {
		return m.appendLog(d, name, text, files)
	})
}

// appendLog writes the entry for d (called inside update, under the lock).
func (m *Module) appendLog(d *Doc, name, text string, files []string) error {
	if d.NoteFile == "" {
		taken, err := m.takenNotes(context.Background())
		if err != nil {
			return err
		}
		if d.NoteFile, err = m.pickNoteFile(name, taken); err != nil {
			return err
		}
	}
	abs, err := m.notePath(d.NoteFile)
	if err != nil {
		return err
	}
	at := m.now()
	if m.d.Append != nil {
		if err := m.d.Append(d.NoteFile, strings.TrimRight(formatEntry(at, text, files), "\n")); err != nil {
			return err
		}
	} else if err := appendEntry(abs, name, at, text, files); err != nil {
		return err
	}
	d.LastLogAt = at.UnixMilli()
	return nil
}

// Log reads the project's log, newest entry first.
func (m *Module) Log(ctx context.Context, id string) ([]LogEntry, error) {
	_, d, err := m.load(ctx, id)
	if err != nil {
		return nil, err
	}
	if d.NoteFile == "" {
		return []LogEntry{}, nil
	}
	abs, err := m.notePath(d.NoteFile)
	if err != nil {
		return nil, err
	}
	text, err := readNote(abs)
	if errors.Is(err, fs.ErrNotExist) {
		return []LogEntry{}, nil
	}
	if err != nil {
		return nil, err
	}
	entries := parseLog(text)
	slices.Reverse(entries)
	return entries, nil
}

// ---- files and the wall ----

var pictureExts = []string{".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic", ".heif"}

func isPicture(path string) bool {
	return slices.Contains(pictureExts, strings.ToLower(filepath.Ext(path)))
}

func cleanPaths(paths []string) []string {
	out := make([]string, 0, len(paths))
	seen := map[string]bool{}
	for _, p := range paths {
		if p == "" || !filepath.IsAbs(p) {
			continue
		}
		p = filepath.Clean(p)
		if fi, err := os.Stat(p); err != nil || fi.IsDir() {
			continue
		}
		if !seen[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	return out
}

// AddFiles attaches Library files by reference.
func (m *Module) AddFiles(ctx context.Context, id string, paths []string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, now int64) error {
		return addFiles(d, paths, now)
	})
}

func addFiles(d *Doc, paths []string, now int64) error {
	for _, p := range cleanPaths(paths) {
		if slices.ContainsFunc(d.Files, func(f FileRef) bool { return f.Path == p }) {
			continue
		}
		if len(d.Files) >= MaxFiles {
			return core.ValidationError(fmt.Sprintf("A project holds up to %d files", MaxFiles), nil)
		}
		d.Files = append(d.Files, FileRef{Path: p, Name: filepath.Base(p), AddedAt: now})
	}
	return nil
}

// RemoveFiles detaches files (they stay in the Library).
func (m *Module) RemoveFiles(ctx context.Context, id string, paths []string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		d.Files = slices.DeleteFunc(d.Files, func(f FileRef) bool { return slices.Contains(paths, f.Path) })
		return nil
	})
}

// AddPictures puts progress photos on the wall, dated by the file's modified time.
func (m *Module) AddPictures(ctx context.Context, id string, paths []string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, now int64) error {
		return addPictures(d, paths, now)
	})
}

func addPictures(d *Doc, paths []string, now int64) error {
	for _, p := range cleanPaths(paths) {
		if !isPicture(p) || slices.ContainsFunc(d.Wall, func(w Picture) bool { return w.Path == p }) {
			continue
		}
		if len(d.Wall) >= MaxWall {
			return core.ValidationError(fmt.Sprintf("The wall holds up to %d pictures", MaxWall), nil)
		}
		at := now
		if fi, err := os.Stat(p); err == nil && fi.ModTime().UnixMilli() > 0 {
			at = fi.ModTime().UnixMilli()
		}
		d.Wall = append(d.Wall, Picture{ID: core.NewID(), Path: p, At: at})
	}
	slices.SortStableFunc(d.Wall, func(a, b Picture) int { return int(a.At - b.At) })
	return nil
}

// SetCaption names a wall picture.
func (m *Module) SetCaption(ctx context.Context, id, pictureID, caption string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		i := slices.IndexFunc(d.Wall, func(w Picture) bool { return w.ID == pictureID })
		if i < 0 {
			return core.Errorf(core.CodeNotFound, "That picture is gone")
		}
		d.Wall[i].Caption = oneLine(caption, 200)
		return nil
	})
}

// RemovePictures takes pictures off the wall (the files stay).
func (m *Module) RemovePictures(ctx context.Context, id string, pictureIDs []string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		d.Wall = slices.DeleteFunc(d.Wall, func(w Picture) bool { return slices.Contains(pictureIDs, w.ID) })
		return nil
	})
}

// ---- sessions ----

// StartTimer starts the project's own timer (one at a time).
func (m *Module) StartTimer(ctx context.Context, id string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, now int64) error {
		if d.TimerStartedAt == 0 {
			d.TimerStartedAt = now
		}
		return nil
	})
}

// StopTimer ends the timer and records the session.
func (m *Module) StopTimer(ctx context.Context, id, note string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, now int64) error {
		if d.TimerStartedAt == 0 {
			return nil
		}
		err := addSession(d, Session{Source: SourceTimer, StartedAt: d.TimerStartedAt, EndedAt: now, Note: oneLine(note, 200)})
		d.TimerStartedAt = 0
		return err
	})
}

// AddSession records time worked afterwards: minutes ending now.
func (m *Module) AddSession(ctx context.Context, id string, minutes int, note string) (Project, error) {
	if minutes < 1 || minutes > 24*60 {
		return Project{}, core.ValidationError("Enter between 1 minute and 24 hours", map[string]string{"minutes": "Out of range"})
	}
	return m.update(ctx, id, func(d *Doc, now int64) error {
		return addSession(d, Session{Source: SourceManual, StartedAt: now - int64(minutes)*60_000, EndedAt: now, Note: oneLine(note, 200)})
	})
}

// RecordFocus notes a Focus Lock session started for this project. The UI
// starts the session through the Focus service and reports it here; time
// accrues from startedAt until endsAt (or until the user ends it early).
func (m *Module) RecordFocus(ctx context.Context, id, focusID string, startedAt, endsAt int64) (Project, error) {
	if endsAt <= startedAt {
		return Project{}, core.ValidationError("A Focus session must end after it starts", nil)
	}
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		return addSession(d, Session{Source: SourceFocus, StartedAt: startedAt, EndedAt: endsAt, FocusID: focusID})
	})
}

// EndSession ends a running session now (a Focus session ended early).
func (m *Module) EndSession(ctx context.Context, id, sessionID string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, now int64) error {
		i := slices.IndexFunc(d.Sessions, func(s Session) bool { return s.ID == sessionID })
		if i < 0 {
			return core.Errorf(core.CodeNotFound, "That session is gone")
		}
		if d.Sessions[i].EndedAt > now {
			d.Sessions[i].EndedAt = max(now, d.Sessions[i].StartedAt)
		}
		return nil
	})
}

// RemoveSession deletes a recorded session.
func (m *Module) RemoveSession(ctx context.Context, id, sessionID string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		d.Sessions = slices.DeleteFunc(d.Sessions, func(s Session) bool { return s.ID == sessionID })
		return nil
	})
}

func addSession(d *Doc, s Session) error {
	if len(d.Sessions) >= MaxSessions {
		return core.ValidationError(fmt.Sprintf("A project keeps up to %d sessions", MaxSessions), nil)
	}
	s.ID = core.NewID()
	d.Sessions = append(d.Sessions, s)
	return nil
}

// ---- metrics ----

// AddMetric defines a number to track.
func (m *Module) AddMetric(ctx context.Context, id, name, unit string) (Project, error) {
	name = oneLine(name, MaxMetricName)
	if name == "" {
		return Project{}, core.ValidationError("Name the number you want to track", map[string]string{"name": "Required"})
	}
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		if len(d.Metrics) >= MaxMetrics {
			return core.ValidationError(fmt.Sprintf("A project tracks up to %d numbers", MaxMetrics), nil)
		}
		if slices.ContainsFunc(d.Metrics, func(x Metric) bool { return strings.EqualFold(x.Name, name) }) {
			return core.ValidationError("You already track a number with that name", map[string]string{"name": "Taken"})
		}
		d.Metrics = append(d.Metrics, Metric{ID: core.NewID(), Name: name, Unit: oneLine(unit, 16), Points: []Point{}})
		return nil
	})
}

// RemoveMetric stops tracking a number and drops its readings.
func (m *Module) RemoveMetric(ctx context.Context, id, metricID string) (Project, error) {
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		d.Metrics = slices.DeleteFunc(d.Metrics, func(x Metric) bool { return x.ID == metricID })
		return nil
	})
}

// AddPoint records a reading (at 0 = now).
func (m *Module) AddPoint(ctx context.Context, id, metricID string, value float64, at int64) (Project, error) {
	if value != value || value > 1e15 || value < -1e15 {
		return Project{}, core.ValidationError("Enter a number", map[string]string{"value": "Not a number"})
	}
	return m.update(ctx, id, func(d *Doc, now int64) error {
		i := slices.IndexFunc(d.Metrics, func(x Metric) bool { return x.ID == metricID })
		if i < 0 {
			return core.Errorf(core.CodeNotFound, "That number isn't tracked any more")
		}
		if at <= 0 {
			at = now
		}
		mt := &d.Metrics[i]
		if len(mt.Points) >= MaxPoints {
			mt.Points = mt.Points[len(mt.Points)-MaxPoints+1:]
		}
		mt.Points = append(mt.Points, Point{At: at, Value: value})
		slices.SortStableFunc(mt.Points, func(a, b Point) int {
			switch {
			case a.At < b.At:
				return -1
			case a.At > b.At:
				return 1
			}
			return 0
		})
		return nil
	})
}

// RemovePoint deletes the reading made at the given time.
func (m *Module) RemovePoint(ctx context.Context, id, metricID string, at int64) (Project, error) {
	return m.update(ctx, id, func(d *Doc, _ int64) error {
		i := slices.IndexFunc(d.Metrics, func(x Metric) bool { return x.ID == metricID })
		if i < 0 {
			return nil
		}
		d.Metrics[i].Points = slices.DeleteFunc(d.Metrics[i].Points, func(p Point) bool { return p.At == at })
		return nil
	})
}
