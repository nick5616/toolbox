package arrangework

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
	"toolbox/core/sidecar"
)

// ActionPrepare listens to files: beat grid, key, chords, notes, phrases,
// energy and the values that draw each sound's body.
const ActionPrepare = "prepare"

// MaxPrepare caps the files of one job.
const MaxPrepare = 64

// PrepareFile is one file to prepare.
type PrepareFile struct {
	Path string `json:"path"`
	// Role is a hint; "" is guessed from the name.
	Role arrange.Role `json:"role"`
	// Words is an existing transcript of a voice.
	Words []arrange.Word `json:"words"`
}

// PrepareData is the action's data.
type PrepareData struct {
	Files []PrepareFile `json:"files"`
	// BPM is a tempo that is already known (loops, Ableton sets); 0 = find it.
	BPM float64 `json:"bpm"`
	// Group says the files are parts of one song (or loops made to play
	// together): they share one beat grid.
	Group bool `json:"group"`
	// Force listens again even when cached.
	Force bool `json:"force"`
}

// PreparedFile is one entry of the job's result.
type PreparedFile struct {
	Path        string  `json:"path"`
	FileKey     string  `json:"fileKey"`
	BPM         float64 `json:"bpm"`
	FirstMs     float64 `json:"firstMs"`
	Steady      bool    `json:"steady"`
	Confirmed   bool    `json:"confirmed"`
	Problem     string  `json:"problem"`
	MedianErrMs float64 `json:"medianErrMs"`
	Key         string  `json:"key"`
	DurationMs  float64 `json:"durationMs"`
	Silent      bool    `json:"silent"`
	Cached      bool    `json:"cached"`
}

// PrepareResult is the job's result; it grows as files finish.
type PrepareResult struct {
	Files []PreparedFile `json:"files"`
}

// prepareMeta records how a cached track was made, beside track.json.
type prepareMeta struct {
	Group string       `json:"group"` // signature of the files that shared its grid
	Role  arrange.Role `json:"role"`
	BPM   float64      `json:"bpm"`
	Words int          `json:"words"`
}

func init() {
	registerAction(ActionPrepare, Action{Title: "Listening", Validate: validatePrepare, Run: runPrepare})
}

func parsePrepare(raw json.RawMessage) (PrepareData, error) {
	var d PrepareData
	if err := json.Unmarshal(raw, &d); err != nil {
		return d, core.ValidationError("Nothing to listen to", nil)
	}
	return d, nil
}

func validatePrepare(_ *Module, inputs []string, raw json.RawMessage) error {
	d, err := parsePrepare(raw)
	if err != nil {
		return err
	}
	switch {
	case len(d.Files) == 0:
		return core.ValidationError("Choose a sound first", nil)
	case len(d.Files) > MaxPrepare:
		return core.ValidationError(fmt.Sprintf("At most %d sounds at a time", MaxPrepare), nil)
	case d.BPM < 0 || d.BPM > 400:
		return core.ValidationError("That tempo is out of range", nil)
	}
	for _, f := range d.Files {
		if !slices.Contains(inputs, f.Path) {
			return core.ValidationError("The files and the job's inputs don't match", nil)
		}
		if f.Role != "" && !slices.Contains(arrange.Roles, f.Role) {
			return core.ValidationError(fmt.Sprintf("Unknown role %q", f.Role), nil)
		}
	}
	return nil
}

type prepareItem struct {
	PrepareFile
	key string
}

// groupSignature names a set of files that share a grid ("" for one file).
func groupSignature(items []prepareItem) string {
	if len(items) < 2 {
		return ""
	}
	keys := make([]string, len(items))
	for i, it := range items {
		keys[i] = it.key
	}
	slices.Sort(keys)
	return strings.Join(slices.Compact(keys), "+")
}

// cached returns the prepared track when it still answers the request.
func cached(store *tracks.Store, it prepareItem, group string, bpm float64) *arrange.Track {
	t, err := store.ByKey(it.key)
	if err != nil || t == nil {
		return nil
	}
	var m prepareMeta
	b, err := os.ReadFile(filepath.Join(store.KeyDir(it.key), "prepare.json"))
	if err != nil || json.Unmarshal(b, &m) != nil {
		return nil
	}
	if group != "" && m.Group != group {
		return nil // its grid has to be shared with these files
	}
	if bpm > 0 && m.BPM != bpm {
		return nil
	}
	if it.Role != "" && m.Role != it.Role {
		return nil
	}
	if len(it.Words) > 0 && m.Words != len(it.Words) {
		return nil
	}
	return t
}

func result(it prepareItem, t *arrange.Track, fromCache bool) PreparedFile {
	return PreparedFile{
		Path: it.Path, FileKey: it.key, BPM: t.Grid.BPM, FirstMs: t.Grid.FirstMs, Steady: t.Grid.Steady,
		Confirmed: t.Grid.Confirmed, Problem: t.Grid.Problem, MedianErrMs: t.Grid.MedianErr, Key: t.Key,
		DurationMs: t.DurationMs, Silent: t.Silent, Cached: fromCache,
	}
}

func runPrepare(ctx context.Context, m *Module, job *core.JobContext, raw json.RawMessage) error {
	d, err := parsePrepare(raw)
	if err != nil {
		return err
	}
	items := make([]prepareItem, 0, len(d.Files))
	keys := []string{}
	for _, f := range d.Files {
		key, err := m.Tracks().Key(f.Path)
		if err != nil {
			return core.Errorf(core.CodeNotFound, "%s has moved or been deleted", filepath.Base(f.Path)).WithCause(err)
		}
		if f.Role == "" {
			f.Role = tracks.GuessRole(f.Path)
		}
		items = append(items, prepareItem{f, key})
		keys = append(keys, key)
	}
	if len(items) == 1 {
		job.SetTitle("Listening to " + filepath.Base(items[0].Path))
	} else {
		job.SetTitle(fmt.Sprintf("Listening to %d sounds", len(items)))
	}
	unlock, err := m.state().locks.lock(ctx, keys)
	if err != nil {
		return err
	}
	defer unlock()

	// A group is heard together or not at all; loose files go one by one.
	batches := [][]prepareItem{items}
	if !d.Group {
		batches = batches[:0]
		for _, it := range items {
			batches = append(batches, []prepareItem{it})
		}
	}
	res := PrepareResult{Files: []PreparedFile{}}
	publish := func() {
		if err := job.SetResult(res); err != nil {
			job.Logf("result not recorded: %v", err)
		}
	}
	for n, batch := range batches {
		if err := ctx.Err(); err != nil {
			return err
		}
		group := groupSignature(batch)
		have := make([]*arrange.Track, len(batch))
		all := !d.Force
		for i, it := range batch {
			if all {
				have[i] = cached(m.Tracks(), it, group, d.BPM)
				all = have[i] != nil
			}
		}
		if !all {
			part := job.Scoped(float64(n)/float64(len(batches)), float64(n+1)/float64(len(batches)))
			if err := m.listen(ctx, part, batch, group, d.BPM); err != nil {
				return err
			}
		}
		for i, it := range batch {
			t := have[i]
			if !all {
				if t, err = m.Tracks().ByKey(it.key); err != nil {
					return err
				}
				if t == nil {
					return core.Errorf(core.CodeToolFailed, "The engine didn't describe %s", filepath.Base(it.Path))
				}
			}
			res.Files = append(res.Files, result(it, t, all))
		}
		publish()
		job.Progress(float64(n+1)/float64(len(batches)), "Ready")
	}
	return nil
}

// ears is how many songs are heard at once.
var ears = make(chan struct{}, 2)

// listen calls arrange.prepare for a batch and records how it was made.
func (m *Module) listen(ctx context.Context, job *core.JobContext, batch []prepareItem, group string, bpm float64) error {
	if _, err := job.Tool(sidecar.DepID); err != nil {
		return err
	}
	files := make([]map[string]any, 0, len(batch))
	seen := map[string]bool{}
	for _, it := range batch {
		if seen[it.key] { // the same sound twice is heard once
			continue
		}
		seen[it.key] = true
		dir := m.Tracks().KeyDir(it.key)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return fmt.Errorf("make the sound cache: %w", err)
		}
		files = append(files, map[string]any{"path": it.Path, "outDir": dir, "role": it.Role, "fileKey": it.key, "words": it.Words})
	}
	// the engine is one process: more than two songs at a time only slow each other
	select {
	case ears <- struct{}{}:
		defer func() { <-ears }()
	case <-ctx.Done():
		return ctx.Err()
	}
	_, err := m.Cfg.Engine.Call(ctx, "arrange.prepare", map[string]any{"files": files, "bpm": bpm}, func(e sidecar.Event) {
		switch e.Kind {
		case "progress":
			job.Progress(e.Pct, e.Msg)
		case "log":
			job.Log(core.StreamSystem, e.Line)
		}
	})
	if err != nil {
		return err
	}
	for _, it := range batch {
		b, err := json.Marshal(prepareMeta{Group: group, Role: it.Role, BPM: bpm, Words: len(it.Words)})
		if err != nil {
			return fmt.Errorf("encode prepare record: %w", err)
		}
		if err := os.WriteFile(filepath.Join(m.Tracks().KeyDir(it.key), "prepare.json"), b, 0o644); err != nil {
			return fmt.Errorf("write prepare record: %w", err)
		}
	}
	return nil
}
