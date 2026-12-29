package projectdocs

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"toolbox/core"
)

// Why a version was kept (docs/specs/project-history.md §2).
const (
	ReasonAuto          = "auto"
	ReasonBeforeLoss    = "before-loss"
	ReasonBeforeRestore = "before-restore"
	ReasonBeforeDelete  = "before-delete"
	ReasonRescue        = "rescue"
)

var reasons = []string{ReasonBeforeRestore, ReasonBeforeDelete, ReasonBeforeLoss, ReasonRescue, ReasonAuto}

const (
	// SnapshotEvery is how often a save keeps the document it replaces.
	SnapshotEvery = 10 * time.Minute
	// LossEvery is the shortest gap between two before-loss versions.
	LossEvery = time.Minute
	// KeepAll is how long every version stays; older ones are thinned to the
	// newest of each UTC day.
	KeepAll = 30 * 24 * time.Hour

	historyDirName = "project-history"
	stampLayout    = "20060102T150405.000Z"
	versionExt     = ".json.gz"
)

// Version is one kept earlier document of a project.
type Version struct {
	ID     string `json:"id"`     // the file name
	Time   int64  `json:"time"`   // Unix ms
	Reason string `json:"reason"` // auto, before-loss, before-restore, before-delete, rescue
	Bytes  int64  `json:"bytes"`  // size of the file on disk (gzip)
}

type newest struct {
	ms     int64
	reason string
	ok     bool
}

func (d *Docs) now() time.Time {
	if d.Now != nil {
		return d.Now()
	}
	return time.Now()
}

// historyRoot is <support>/project-history, next to (never inside) the
// projects folder, which Delete removes folder by folder.
func historyRoot(projectsRoot string) string {
	return filepath.Join(filepath.Dir(projectsRoot), historyDirName)
}

// HistoryDir is the project's folder of versions (not created).
func (d *Docs) HistoryDir(id string) string { return filepath.Join(historyRoot(d.Root), id) }

func validID(id string) bool {
	return id != "" && id != "." && id != ".." && !strings.ContainsAny(id, `/\`) && filepath.Base(id) == id
}

func parseVersionName(name string) (ms int64, reason string, ok bool) {
	if !strings.HasSuffix(name, versionExt) {
		return 0, "", false
	}
	base := strings.TrimSuffix(name, versionExt)
	if len(base) < len(stampLayout)+2 || base[len(stampLayout)] != '-' {
		return 0, "", false
	}
	t, err := time.ParseInLocation(stampLayout, base[:len(stampLayout)], time.UTC)
	if err != nil {
		return 0, "", false
	}
	rest := base[len(stampLayout)+1:]
	for _, r := range reasons {
		if rest == r || strings.HasPrefix(rest, r+"-") {
			return t.UnixMilli(), r, true
		}
	}
	return 0, "", false
}

func listVersions(dir string) []Version {
	out := []Version{}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return out
	}
	for _, e := range entries {
		if !e.Type().IsRegular() {
			continue
		}
		ms, reason, ok := parseVersionName(e.Name())
		if !ok {
			continue
		}
		var size int64
		if fi, err := e.Info(); err == nil {
			size = fi.Size()
		}
		out = append(out, Version{ID: e.Name(), Time: ms, Reason: reason, Bytes: size})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Time != out[j].Time {
			return out[i].Time > out[j].Time
		}
		if len(out[i].ID) != len(out[j].ID) { // a "-2" clash suffix was written later
			return len(out[i].ID) > len(out[j].ID)
		}
		return out[i].ID > out[j].ID
	})
	return out
}

// Versions lists a project's kept versions, newest first. It works for
// deleted projects too.
func (d *Docs) Versions(id string) ([]Version, error) {
	if !validID(id) {
		return nil, core.ValidationError("Unknown project", nil)
	}
	return listVersions(d.HistoryDir(id)), nil
}

func (d *Docs) newestOf(id string) newest {
	d.histMu.Lock()
	defer d.histMu.Unlock()
	if n, ok := d.newestMem[id]; ok {
		return n
	}
	n := newest{}
	if vs := listVersions(d.HistoryDir(id)); len(vs) > 0 {
		n = newest{ms: vs[0].Time, reason: vs[0].Reason, ok: true}
	}
	if d.newestMem == nil {
		d.newestMem = map[string]newest{}
	}
	d.newestMem[id] = n
	return n
}

// writeVersion keeps data as a version, atomically.
func (d *Docs) writeVersion(id, reason, data string) error {
	if d.Root == "" {
		return nil // no support folder to keep versions in (tests)
	}
	if !validID(id) {
		return fmt.Errorf("project history: bad id")
	}
	dir := d.HistoryDir(id)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("project history: %w", err)
	}
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	if _, err := zw.Write([]byte(data)); err != nil {
		return fmt.Errorf("project history: %w", err)
	}
	if err := zw.Close(); err != nil {
		return fmt.Errorf("project history: %w", err)
	}
	t := d.now().UTC()
	stamp := t.Format(stampLayout)
	final := ""
	for n := 1; n < 10000; n++ {
		name := stamp + "-" + reason
		if n > 1 {
			name += fmt.Sprintf("-%d", n)
		}
		name += versionExt
		if _, err := os.Stat(filepath.Join(dir, name)); os.IsNotExist(err) {
			final = name
			break
		}
	}
	if final == "" {
		return fmt.Errorf("project history: no free name")
	}
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return fmt.Errorf("project history: %w", err)
	}
	tmpName := tmp.Name()
	_, werr := tmp.Write(buf.Bytes())
	cerr := tmp.Close()
	if werr != nil || cerr != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("project history: write: %v %v", werr, cerr)
	}
	_ = os.Chmod(tmpName, 0o644)
	if err := os.Rename(tmpName, filepath.Join(dir, final)); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("project history: %w", err)
	}
	d.histMu.Lock()
	if d.newestMem == nil {
		d.newestMem = map[string]newest{}
	}
	if cur := d.newestMem[id]; !cur.ok || t.UnixMilli() >= cur.ms {
		d.newestMem[id] = newest{ms: t.UnixMilli(), reason: reason, ok: true}
	}
	d.histMu.Unlock()
	return nil
}

// versionBeforeSave keeps the document a save is about to replace when a
// version is due. It never fails the save.
func (d *Docs) versionBeforeSave(ctx context.Context, id string, loaded *core.StoredProject, next string) {
	nw := d.now().UnixMilli()
	nv := d.newestOf(id)
	due := !nv.ok || nw-nv.ms >= SnapshotEvery.Milliseconds()
	if !due && d.Loses == nil {
		return
	}
	var old core.StoredProject
	if loaded != nil {
		old = *loaded
	} else {
		p, err := d.Load(ctx, id)
		if err != nil {
			slog.Warn("project history: read", "err", err)
			return
		}
		old = p
	}
	if old.Data == next || old.Data == "" {
		return
	}
	reason := ""
	if d.Loses != nil && d.Loses(old.Data, next) {
		if !(nv.ok && nw-nv.ms < LossEvery.Milliseconds() && nv.reason == ReasonBeforeLoss) {
			reason = ReasonBeforeLoss
		}
	}
	if reason == "" && due {
		reason = ReasonAuto
	}
	if reason == "" {
		return
	}
	if err := d.writeVersion(id, reason, old.Data); err != nil {
		slog.Warn("project history", "id", id, "err", err)
	}
}

// RescueEvery is how long a rescue version is replaced by the next one
// rather than kept beside it, so a save that keeps failing (autosave every
// few seconds) keeps its latest work without filling the disk.
const RescueEvery = time.Minute

// Rescue keeps data (a document a save refused) as a version. The newest
// rescue is always the latest refused document.
func (d *Docs) Rescue(id string, data string) {
	prev := d.newestOf(id)
	var prevID string
	if prev.ok && prev.reason == ReasonRescue && d.now().UnixMilli()-prev.ms < RescueEvery.Milliseconds() {
		if vs := listVersions(d.HistoryDir(id)); len(vs) > 0 && vs[0].Reason == ReasonRescue {
			prevID = vs[0].ID
		}
	}
	if err := d.writeVersion(id, ReasonRescue, data); err != nil {
		slog.Warn("project history: rescue", "id", id, "err", err)
		return
	}
	if prevID != "" {
		// Keep the first rescue of a run (when the failing began) and the latest.
		vs := listVersions(d.HistoryDir(id))
		if len(vs) >= 3 && vs[1].ID == prevID && vs[2].Reason == ReasonRescue && prev.ms-vs[2].Time < RescueEvery.Milliseconds() {
			_ = os.Remove(filepath.Join(d.HistoryDir(id), prevID))
		}
	}
}

// ReadVersion returns the document a version holds.
func (d *Docs) ReadVersion(id, versionID string) (string, error) {
	if !validID(id) || !validID(versionID) || !strings.HasSuffix(versionID, versionExt) {
		return "", core.ValidationError("Unknown version", nil)
	}
	path := filepath.Join(d.HistoryDir(id), versionID)
	fi, err := os.Lstat(path)
	if err != nil || !fi.Mode().IsRegular() {
		return "", core.ValidationError("Unknown version", nil)
	}
	f, err := os.Open(path)
	if err != nil {
		return "", fmt.Errorf("read version: %w", err)
	}
	defer f.Close()
	zr, err := gzip.NewReader(f)
	if err != nil {
		return "", fmt.Errorf("read version: %w", err)
	}
	defer zr.Close()
	b, err := io.ReadAll(io.LimitReader(zr, int64(core.MaxProjectBytes)+1))
	if err != nil {
		return "", fmt.Errorf("read version: %w", err)
	}
	if len(b) > core.MaxProjectBytes {
		return "", core.ValidationError("This version is too large", nil)
	}
	return string(b), nil
}

// Restore puts a version back as the project's document (the project's
// current one is kept first as before-restore). A deleted project comes back
// under its id, named "Restored project".
func (d *Docs) Restore(ctx context.Context, id, versionID string) (core.ProjectInfo, error) {
	data, err := d.ReadVersion(id, versionID)
	if err != nil {
		return core.ProjectInfo{}, err
	}
	now := core.NowMillis()
	p := core.StoredProject{ID: id, Kind: d.Kind, Name: "Restored project", CreatedAt: now}
	cur, err := d.Store.GetProject(ctx, id)
	switch {
	case err == nil:
		if cur.Kind != d.Kind {
			return core.ProjectInfo{}, core.Errorf(core.CodeNotFound, "Project not found")
		}
		if err := d.writeVersion(id, ReasonBeforeRestore, cur.Data); err != nil {
			return core.ProjectInfo{}, fmt.Errorf("keeping the current version first: %w", err)
		}
		p = cur
	case isNotFound(err):
	default:
		return core.ProjectInfo{}, err
	}
	p.Data, p.UpdatedAt = data, now
	if err := d.Store.PutProject(ctx, p); err != nil {
		return core.ProjectInfo{}, err
	}
	notifySaved(id)
	return d.Info(p), nil
}

func isNotFound(err error) bool {
	var ae *core.AppError
	return errors.As(err, &ae) && ae.Code == core.CodeNotFound
}

// PruneHistory thins old versions: younger than KeepAll stay; older ones keep
// only the newest of each UTC day. A project's newest version always stays;
// empty folders go. root is the projects folder (Docs.Root).
func PruneHistory(root string, now time.Time) {
	hroot := historyRoot(root)
	dirs, err := os.ReadDir(hroot)
	if err != nil {
		return
	}
	cut := now.Add(-KeepAll).UnixMilli()
	for _, e := range dirs {
		if !e.IsDir() {
			continue
		}
		dir := filepath.Join(hroot, e.Name())
		vs := listVersions(dir) // newest first
		seen := map[string]bool{}
		for i, v := range vs {
			if v.Time >= cut {
				continue
			}
			day := time.UnixMilli(v.Time).UTC().Format("20060102")
			if i == 0 || !seen[day] {
				seen[day] = true
				continue
			}
			if err := os.Remove(filepath.Join(dir, v.ID)); err != nil {
				slog.Warn("project history: prune", "err", err)
			}
		}
		if rest, err := os.ReadDir(dir); err == nil && len(rest) == 0 {
			_ = os.Remove(dir)
		}
	}
}
