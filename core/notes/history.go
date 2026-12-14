package notes

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"toolbox/core"
)

// History keeps the version a save replaces (SPEC §B0.2): one file per
// snapshot in <support>/notes-history/<note path>/<timestamp>.md, pruned
// after HistoryDays. Autosave would otherwise snapshot every few seconds, so
// a snapshot is taken only when the newest one is older than SnapshotEvery.
const (
	HistoryDays   = 30
	SnapshotEvery = 2 * time.Minute
)

var versionRe = regexp.MustCompile(`^\d{8}-\d{6}\.\d{3}\.md$`)

// Version is one kept version of a note.
type Version struct {
	ID   string `json:"id"`   // the snapshot's file name
	Time int64  `json:"time"` // Unix ms
	Size int64  `json:"size"`
}

func versionTime(id string) time.Time {
	t, err := time.ParseInLocation("20060102-150405.000", strings.TrimSuffix(id, ".md"), time.Local)
	if err != nil {
		return time.Time{}
	}
	return t
}

func (n *Notebook) historyDirOf(rel string) string {
	return filepath.Join(n.cfg.HistoryDir, filepath.FromSlash(rel))
}

// snapshot copies the current file into history unless a recent one exists.
func (n *Notebook) snapshot(rel string, current []byte, force bool) {
	if n.cfg.HistoryDir == "" || len(current) == 0 {
		return
	}
	dir := n.historyDirOf(rel)
	if vs := n.versionsIn(dir); !force && len(vs) > 0 && n.now().Sub(time.UnixMilli(vs[0].Time)) < SnapshotEvery {
		return
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return // history is best-effort: never block a save
	}
	name := n.now().Format("20060102-150405.000") + ".md"
	_ = os.WriteFile(filepath.Join(dir, name), current, 0o644)
}

func (n *Notebook) versionsIn(dir string) []Version {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	out := []Version{}
	for _, e := range ents {
		if e.IsDir() || !versionRe.MatchString(e.Name()) {
			continue
		}
		t := versionTime(e.Name())
		if t.IsZero() {
			continue
		}
		var size int64
		if info, err := e.Info(); err == nil {
			size = info.Size()
		}
		out = append(out, Version{ID: e.Name(), Time: t.UnixMilli(), Size: size})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	return out
}

// Versions lists the kept versions of a note, newest first.
func (n *Notebook) Versions(rel string) ([]Version, error) {
	p, err := CleanPath(rel)
	if err != nil {
		return nil, err
	}
	vs := n.versionsIn(n.historyDirOf(p))
	if vs == nil {
		vs = []Version{}
	}
	return vs, nil
}

// ReadVersion returns a kept version's text.
func (n *Notebook) ReadVersion(rel, id string) (string, error) {
	p, err := CleanPath(rel)
	if err != nil {
		return "", err
	}
	if !versionRe.MatchString(id) {
		return "", core.ValidationError("That version isn't valid", nil)
	}
	b, err := os.ReadFile(filepath.Join(n.historyDirOf(p), id))
	if err != nil {
		return "", core.Errorf(core.CodeNotFound, "That version is gone").WithCause(err)
	}
	return strings.ToValidUTF8(string(b), "�"), nil
}

// PruneHistory deletes snapshots older than HistoryDays and empty folders.
// It returns how many files it removed.
func (n *Notebook) PruneHistory() int {
	if n.cfg.HistoryDir == "" {
		return 0
	}
	cut := n.now().AddDate(0, 0, -HistoryDays)
	removed := 0
	var dirs []string
	_ = filepath.WalkDir(n.cfg.HistoryDir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			dirs = append(dirs, p)
			return nil
		}
		if !versionRe.MatchString(d.Name()) {
			return nil
		}
		if t := versionTime(d.Name()); !t.IsZero() && t.Before(cut) {
			if os.Remove(p) == nil {
				removed++
			}
		}
		return nil
	})
	for i := len(dirs) - 1; i >= 0; i-- {
		if dirs[i] != n.cfg.HistoryDir {
			_ = os.Remove(dirs[i]) // only succeeds when empty
		}
	}
	return removed
}

func (n *Notebook) now() time.Time {
	if n.cfg.Now != nil {
		return n.cfg.Now()
	}
	return time.Now()
}
