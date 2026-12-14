// Package workbench is Workbench (Phase 28 Part B §B2.3): hobby projects with
// next actions, a build log (sections of a plain Markdown note in
// <library>/Notes/Projects/), attached files, time spent, metrics over time
// and a progress wall. Projects are projectdocs kind "workbench".
package workbench

import "time"

// docVersion is the document's schema version.
const docVersion = 1

// Limits (a project document is capped at core.MaxProjectBytes).
const (
	MaxActions    = 500
	MaxFiles      = 500
	MaxSessions   = 2000
	MaxMetrics    = 12
	MaxPoints     = 1000
	MaxWall       = 600
	MaxTextLen    = 2000
	MaxGoalLen    = 300
	MaxLogLen     = 20000
	MaxMetricName = 40

	// StalledDays is how long an active project may go without a log entry
	// before its card dims.
	StalledDays = 14
)

// Status is where a project stands.
type Status string

const (
	StatusIdea   Status = "idea"
	StatusActive Status = "active"
	StatusPaused Status = "paused"
	StatusDone   Status = "done"
)

// Statuses lists them in display order.
var Statuses = []Status{StatusIdea, StatusActive, StatusPaused, StatusDone}

func (s Status) valid() bool {
	for _, v := range Statuses {
		if v == s {
			return true
		}
	}
	return false
}

// SessionSource says how a work session was recorded.
type SessionSource string

const (
	SourceTimer  SessionSource = "timer"  // the project's own timer
	SourceFocus  SessionSource = "focus"  // a Focus Lock session started for the project
	SourceManual SessionSource = "manual" // typed in afterwards
)

// Action is one next action on the checklist.
type Action struct {
	ID        string `json:"id"`
	Text      string `json:"text"`
	Done      bool   `json:"done"`
	CreatedAt int64  `json:"createdAt"`
	DoneAt    int64  `json:"doneAt"`
}

// FileRef is a Library file attached by reference (never copied).
type FileRef struct {
	Path    string `json:"path"`
	Name    string `json:"name"`
	AddedAt int64  `json:"addedAt"`
}

// Session is one stretch of work. A Focus session's EndedAt is its planned
// end until it finishes or the user ends it early.
type Session struct {
	ID        string        `json:"id"`
	Source    SessionSource `json:"source"`
	StartedAt int64         `json:"startedAt"`
	EndedAt   int64         `json:"endedAt"`
	FocusID   string        `json:"focusId"`
	Note      string        `json:"note"`
}

// Millis is the time the session has accrued at now.
func (s Session) Millis(now int64) int64 {
	end := min(s.EndedAt, now)
	return max(0, end-s.StartedAt)
}

// Running reports whether the session's end is still ahead.
func (s Session) Running(now int64) bool { return s.EndedAt > now }

// Point is one reading of a metric.
type Point struct {
	At    int64   `json:"at"`
	Value float64 `json:"value"`
}

// Metric is a number the user tracks over time (BPM reached, prints, words).
type Metric struct {
	ID     string  `json:"id"`
	Name   string  `json:"name"`
	Unit   string  `json:"unit"`
	Points []Point `json:"points"`
}

// Picture is one progress photo on the wall.
type Picture struct {
	ID      string `json:"id"`
	Path    string `json:"path"`
	At      int64  `json:"at"`
	Caption string `json:"caption"`
}

// Doc is a Workbench project's document.
type Doc struct {
	Version  int       `json:"version"`
	Status   Status    `json:"status"`
	Goal     string    `json:"goal"`
	Actions  []Action  `json:"actions"`
	Files    []FileRef `json:"files"`
	Sessions []Session `json:"sessions"`
	Metrics  []Metric  `json:"metrics"`
	Wall     []Picture `json:"wall"`
	// NoteFile is the project's note relative to <library>/Notes ("Projects/<name>.md").
	NoteFile string `json:"noteFile"`
	// LastLogAt is when the last log entry was written (Unix ms, 0 = never).
	LastLogAt int64 `json:"lastLogAt"`
	// TimerStartedAt is set while the project's own timer runs (0 = stopped).
	TimerStartedAt int64 `json:"timerStartedAt"`
}

// NewDoc is a fresh project.
func NewDoc(goal string) Doc {
	d := Doc{Version: docVersion, Status: StatusActive, Goal: goal}
	d.normalize()
	return d
}

// normalize makes every slice non-nil and the status valid.
func (d *Doc) normalize() {
	if d.Version == 0 {
		d.Version = docVersion
	}
	if !d.Status.valid() {
		d.Status = StatusActive
	}
	if d.Actions == nil {
		d.Actions = []Action{}
	}
	if d.Files == nil {
		d.Files = []FileRef{}
	}
	if d.Sessions == nil {
		d.Sessions = []Session{}
	}
	if d.Metrics == nil {
		d.Metrics = []Metric{}
	}
	for i := range d.Metrics {
		if d.Metrics[i].Points == nil {
			d.Metrics[i].Points = []Point{}
		}
	}
	if d.Wall == nil {
		d.Wall = []Picture{}
	}
}

// TotalMillis is all the time worked, including a running timer.
func (d Doc) TotalMillis(now int64) int64 {
	var total int64
	for _, s := range d.Sessions {
		total += s.Millis(now)
	}
	if d.TimerStartedAt > 0 {
		total += max(0, now-d.TimerStartedAt)
	}
	return total
}

// OpenActions counts the unchecked actions.
func (d Doc) OpenActions() int {
	n := 0
	for _, a := range d.Actions {
		if !a.Done {
			n++
		}
	}
	return n
}

// Stalled reports an active project whose last log entry (or, with none, its
// creation) is more than StalledDays old.
func (d Doc) Stalled(createdAt, now int64) bool {
	if d.Status != StatusActive {
		return false
	}
	last := max(d.LastLogAt, createdAt)
	return now-last > int64(StalledDays)*24*int64(time.Hour/time.Millisecond)
}
