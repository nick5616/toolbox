package later

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"

	"toolbox/core"
)

// Limits.
const (
	MaxItems    = 5000
	MaxTitleLen = 200
	MaxNoteLen  = 4000
	MaxBatch    = 500
)

var (
	mediaExts = []string{".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".mp3", ".wav", ".flac", ".m4a", ".ogg", ".opus", ".aac"}
	noteExts  = []string{".md", ".txt"}
	videoSite = []string{"youtube.com", "youtu.be", "vimeo.com", "twitch.tv", "dailymotion.com"}
)

// NewItem is something to queue. Give a URL, a Path, or just a Title (a note).
type NewItem struct {
	Title       string `json:"title"`
	URL         string `json:"url"`
	Path        string `json:"path"`
	Kind        string `json:"kind"` // "" = work it out
	Note        string `json:"note"`
	Project     string `json:"project"`
	SnoozeUntil int64  `json:"snoozeUntil"`
}

// AddResult is what Add did.
type AddResult struct {
	// Items are the queued items, in the order given; one that was already
	// waiting is returned as it is, not added again.
	Items []Item `json:"items"`
	Added int    `json:"added"`
}

func clip(s string, n int) string {
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) > n {
		return string([]rune(s)[:n])
	}
	return s
}

// webURL cleans a link; only http and https are queued.
func webURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", core.ValidationError("That isn't a web link", map[string]string{"url": "Use an http or https link"})
	}
	return u.String(), nil
}

// KindOfPath guesses the kind of a file.
func KindOfPath(path string) string {
	ext := strings.ToLower(filepath.Ext(path))
	switch {
	case ext == ".pdf":
		return KindPDF
	case slices.Contains(mediaExts, ext):
		return KindVideo
	case slices.Contains(noteExts, ext):
		return KindNote
	}
	return KindFile
}

// KindOfURL guesses the kind of a link.
func KindOfURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return KindLink
	}
	host := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
	for _, s := range videoSite {
		if host == s || strings.HasSuffix(host, "."+s) {
			return KindVideo
		}
	}
	if strings.EqualFold(filepath.Ext(u.Path), ".pdf") {
		return KindPDF
	}
	return KindLink
}

func titleOfURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	t := strings.TrimPrefix(u.Hostname(), "www.")
	if p := strings.Trim(u.Path, "/"); p != "" {
		t += "/" + p
	}
	return t
}

func validKind(k string) bool {
	return slices.Contains([]string{KindLink, KindVideo, KindPDF, KindFile, KindNote}, k)
}

func validState(s string) bool {
	return s == StateTodo || s == StateDoing || s == StateDone
}

// build checks one request and makes its item (without ID and times).
func build(n NewItem) (Item, error) {
	it := Item{State: StateTodo, Note: clip(n.Note, MaxNoteLen), Project: n.Project, SnoozeUntil: max(0, n.SnoozeUntil)}
	switch {
	case strings.TrimSpace(n.URL) != "":
		u, err := webURL(n.URL)
		if err != nil {
			return it, err
		}
		it.URL, it.Kind = u, KindOfURL(u)
		it.Title = titleOfURL(u)
	case n.Path != "":
		if !filepath.IsAbs(n.Path) {
			return it, core.ValidationError("That file's path isn't complete", nil)
		}
		p := filepath.Clean(n.Path)
		fi, err := os.Stat(p)
		if err != nil || fi.IsDir() {
			return it, core.Errorf(core.CodeNotFound, "%s can't be found", filepath.Base(p))
		}
		it.Path, it.Kind = p, KindOfPath(p)
		it.Title = strings.TrimSuffix(filepath.Base(p), filepath.Ext(p))
	case strings.TrimSpace(n.Title) != "":
		it.Kind = KindNote
	default:
		return it, core.ValidationError("Give a link, a file or a few words", nil)
	}
	if n.Kind != "" {
		if !validKind(n.Kind) {
			return it, core.ValidationError("That isn't a kind of item", map[string]string{"kind": "Not an option"})
		}
		it.Kind = n.Kind
	}
	if t := clip(n.Title, MaxTitleLen); t != "" {
		it.Title = t
	}
	it.Title = clip(it.Title, MaxTitleLen)
	return it, nil
}

// Add queues items. Something already waiting (same link or file, not done)
// isn't added again.
func (m *Module) Add(ctx context.Context, items []NewItem) (AddResult, error) {
	if len(items) == 0 {
		return AddResult{Items: []Item{}}, nil
	}
	if len(items) > MaxBatch {
		return AddResult{}, core.ValidationError(fmt.Sprintf("Add up to %d items at a time", MaxBatch), nil)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	all, err := m.d.Store.List(ctx)
	if err != nil {
		return AddResult{}, err
	}
	count := len(all)
	res := AddResult{Items: []Item{}}
	now := m.nowMs()
	for _, n := range items {
		it, err := build(n)
		if err != nil {
			return AddResult{}, err
		}
		if old, ok, err := m.d.Store.FindOpen(ctx, it.URL, it.Path); err != nil {
			return AddResult{}, err
		} else if ok {
			res.Items = append(res.Items, old)
			continue
		}
		if count >= MaxItems {
			return AddResult{}, core.ValidationError(fmt.Sprintf("Later holds up to %d items", MaxItems), nil).WithHint("Remove the done ones")
		}
		it.ID, it.CreatedAt, it.UpdatedAt = core.NewID(), now, now
		if err := m.d.Store.Put(ctx, it); err != nil {
			return AddResult{}, err
		}
		count++
		res.Added++
		res.Items = append(res.Items, it)
	}
	return res, nil
}

// update changes one item.
func (m *Module) update(ctx context.Context, id string, fn func(it *Item, now int64) error) (Item, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	it, err := m.d.Store.Get(ctx, id)
	if err != nil {
		return Item{}, err
	}
	now := m.nowMs()
	if err := fn(&it, now); err != nil {
		return Item{}, err
	}
	it.UpdatedAt = now
	if err := m.d.Store.Put(ctx, it); err != nil {
		return Item{}, err
	}
	return it, nil
}

// updateMany applies fn to each of ids that exists and returns them all as
// they now stand.
func (m *Module) updateMany(ctx context.Context, ids []string, fn func(it *Item, now int64)) ([]Item, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.nowMs()
	out := []Item{}
	for _, id := range ids {
		it, err := m.d.Store.Get(ctx, id)
		if core.IsCode(err, core.CodeNotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		fn(&it, now)
		it.UpdatedAt = now
		if err := m.d.Store.Put(ctx, it); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, nil
}

// Items lists the queue, most recently touched first.
func (m *Module) Items(ctx context.Context) ([]Item, error) { return m.d.Store.List(ctx) }

// SetState moves items to To do, Doing or Done (one or many). Done ends a snooze.
func (m *Module) SetState(ctx context.Context, ids []string, state string) ([]Item, error) {
	if !validState(state) {
		return nil, core.ValidationError("That isn't a state", map[string]string{"state": "Choose To do, Doing or Done"})
	}
	return m.updateMany(ctx, ids, func(it *Item, _ int64) {
		it.State = state
		if state == StateDone {
			it.SnoozeUntil = 0
		}
	})
}

// Snooze hides items until a time (0 = bring them back now).
func (m *Module) Snooze(ctx context.Context, ids []string, until int64) ([]Item, error) {
	until = max(0, until)
	return m.updateMany(ctx, ids, func(it *Item, _ int64) { it.SnoozeUntil = until })
}

// SetNote saves the user's note on an item.
func (m *Module) SetNote(ctx context.Context, id, note string) (Item, error) {
	return m.update(ctx, id, func(it *Item, _ int64) error { it.Note = clip(note, MaxNoteLen); return nil })
}

// SetTitle renames an item.
func (m *Module) SetTitle(ctx context.Context, id, title string) (Item, error) {
	title = clip(title, MaxTitleLen)
	if title == "" {
		return Item{}, core.ValidationError("An item needs a title", nil)
	}
	return m.update(ctx, id, func(it *Item, _ int64) error { it.Title = title; return nil })
}

// SetProject links items to a Workbench project ("" = none).
func (m *Module) SetProject(ctx context.Context, ids []string, project string) ([]Item, error) {
	return m.updateMany(ctx, ids, func(it *Item, _ int64) { it.Project = project })
}

// SetPosition remembers how far into a video or audio file the user got. A
// To do item becomes Doing.
func (m *Module) SetPosition(ctx context.Context, id string, ms int64) (Item, error) {
	return m.update(ctx, id, func(it *Item, _ int64) error {
		it.PositionMs = max(0, ms)
		if it.State == StateTodo && ms > 0 {
			it.State = StateDoing
		}
		return nil
	})
}

// Remove deletes items.
func (m *Module) Remove(ctx context.Context, ids []string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.d.Store.Delete(ctx, ids)
}

// ClearDone removes every done item and returns how many went.
func (m *Module) ClearDone(ctx context.Context) (int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	all, err := m.d.Store.List(ctx)
	if err != nil {
		return 0, err
	}
	var ids []string
	for _, it := range all {
		if it.State == StateDone {
			ids = append(ids, it.ID)
		}
	}
	return len(ids), m.d.Store.Delete(ctx, ids)
}

// Continue is the item in progress: the most recently touched Doing item that
// isn't snoozed. nil = none.
func (m *Module) Continue(ctx context.Context) (*Item, error) {
	all, err := m.d.Store.List(ctx)
	if err != nil {
		return nil, err
	}
	now := m.nowMs()
	for _, it := range all { // newest first
		if it.State == StateDoing && it.SnoozeUntil <= now {
			c := it
			return &c, nil
		}
	}
	return nil, nil
}

// Wake lists the snoozed items whose time has come, newest first, and clears
// their snooze so they show up in the queue again.
func (m *Module) Wake(ctx context.Context) ([]Item, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	all, err := m.d.Store.List(ctx)
	if err != nil {
		return nil, err
	}
	now := m.nowMs()
	out := []Item{}
	for _, it := range all {
		if it.SnoozeUntil > 0 && it.SnoozeUntil <= now && it.State != StateDone {
			it.SnoozeUntil = 0
			if err := m.d.Store.Put(ctx, it); err != nil {
				return nil, err
			}
			out = append(out, it)
		}
	}
	return out, nil
}

// Follow watches an archive or download job and, when it finishes, attaches
// its first output to the item as the saved copy. It stops after the job ends.
func (m *Module) Follow(itemID, jobID string) error {
	if m.d.Jobs == nil {
		return core.Errorf(core.CodeInternal, "Jobs aren't available")
	}
	if _, err := m.d.Store.Get(context.Background(), itemID); err != nil {
		return err
	}
	var once sync.Once
	var stop func()
	ready := make(chan struct{}) // closed once stop is set
	defer close(ready)
	stop = m.d.Jobs.Observe(func(j core.Job) {
		if j.ID != jobID {
			return
		}
		switch j.Status {
		case core.JobDone:
			once.Do(func() {
				go func() {
					m.attach(itemID, j)
					<-ready
					stop()
				}()
			})
		case core.JobFailed, core.JobCancelled:
			once.Do(func() { go func() { <-ready; stop() }() })
		}
	})
	return nil
}

func (m *Module) attach(itemID string, j core.Job) {
	if len(j.Outputs) == 0 {
		return
	}
	path := j.Outputs[0].Path
	_, _ = m.update(context.Background(), itemID, func(it *Item, _ int64) error {
		it.Path = path
		if it.Kind == KindLink || it.Kind == KindFile {
			if k := KindOfPath(path); k == KindVideo || k == KindPDF {
				it.Kind = k
			}
		}
		return nil
	})
}
