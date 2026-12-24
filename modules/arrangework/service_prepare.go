package arrangework

import (
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/names"
	"toolbox/core/arrange/tracks"
)

// PrepareOptions are the choices of a Prepare call.
type PrepareOptions struct {
	BPM   float64 `json:"bpm"`
	Group bool    `json:"group"`
	Force bool    `json:"force"`
}

// Prepare queues listening to files: one job for a group (they share a beat
// grid), otherwise one per file. Each job's result is a PrepareResult; when it
// finishes, Track and Bodies have the answers.
func (s *Service) Prepare(files []PrepareFile, opts PrepareOptions) ([]core.Job, error) {
	var batches [][]PrepareFile
	seen := map[string]bool{}
	for _, f := range files {
		if seen[f.Path] {
			continue
		}
		seen[f.Path] = true
		if opts.Group && len(batches) > 0 {
			batches[0] = append(batches[0], f)
			continue
		}
		batches = append(batches, []PrepareFile{f})
	}
	if len(batches) == 0 {
		return nil, core.ValidationError("Choose a sound first", nil)
	}
	// Every batch is checked before any is queued, so none is left half done.
	for _, b := range batches {
		for _, f := range b {
			if !filepath.IsAbs(f.Path) {
				return nil, core.ValidationError("Files must have absolute paths", nil)
			}
			if _, err := os.Stat(f.Path); err != nil {
				return nil, core.Errorf(core.CodeNotFound, "%s has moved or been deleted", filepath.Base(f.Path))
			}
		}
	}
	out := []core.Job{}
	for _, b := range batches {
		inputs := make([]string, len(b))
		for i, f := range b {
			inputs[i] = f.Path
		}
		jobs, err := s.m.Submit(inputs, ActionPrepare, PrepareData{Files: b, BPM: opts.BPM, Group: opts.Group, Force: opts.Force})
		if err != nil {
			return out, err
		}
		out = append(out, jobs...)
	}
	return out, nil
}

// Track is everything heard in a prepared file, or null when it isn't prepared.
func (s *Service) Track(path string) (*arrange.Track, error) {
	t, err := s.m.Tracks().Track(path)
	if err != nil {
		return nil, core.Errorf(core.CodeNotFound, "%s has moved or been deleted", filepath.Base(path)).WithCause(err)
	}
	return t, nil
}

// SoundBody is what a shelf needs to draw one sound, prepared or not.
type SoundBody struct {
	Path     string        `json:"path"`
	Prepared bool          `json:"prepared"`
	Missing  bool          `json:"missing"`
	Body     *arrange.Body `json:"body"`
	BPM      float64       `json:"bpm"`
	Bars     float64       `json:"bars"` // 0 = one-shot
	Key      string        `json:"key"`
	Problem  string        `json:"problem"`
}

// Bodies returns the body of each path, keyed by path.
func (s *Service) Bodies(paths []string) (map[string]SoundBody, error) {
	out := make(map[string]SoundBody, len(paths))
	for _, p := range paths {
		b := SoundBody{Path: p}
		t, err := s.m.Tracks().Track(p)
		switch {
		case err != nil:
			b.Missing = true
		case t != nil:
			body := t.Body
			b.Prepared, b.Body = true, &body
			b.BPM, b.Bars, b.Key, b.Problem = t.Grid.BPM, tracks.Length(t), t.Key, t.Grid.Problem
		}
		out[p] = b
	}
	return out, nil
}

// Groups suggests which files should be prepared together: the stems or loops
// in one folder whose lengths say they were made to play together (equal, or
// one a 2, 4 or 8 times repeat of another). Files that aren't prepared are
// matched by name (stems of one title) only.
func (s *Service) Groups(paths []string) ([][]string, error) {
	items := make([]loopItem, 0, len(paths))
	for _, p := range paths {
		it := loopItem{path: p, dir: filepath.Dir(p), title: stemTitle(p)}
		if names.IsFolder(it.dir) {
			it.title = "in one song's folder"
		}
		if t, err := s.m.Tracks().Track(p); err == nil && t != nil {
			it.ms = t.DurationMs
		}
		items = append(items, it)
	}
	return groupLoops(items), nil
}

type loopItem struct {
	path, dir, title string
	ms               float64
}

// Loops longer than this are songs, grouped only by name.
const maxLoopMs = 60_000

func sameLoop(a, b loopItem) bool {
	if a.dir != b.dir {
		return false
	}
	if a.title != b.title {
		return false
	}
	if a.title != "" {
		return true // drums/bass/vocals of one title
	}
	if a.ms < 1500 || b.ms < 1500 || a.ms > maxLoopMs || b.ms > maxLoopMs {
		return false
	}
	ratio := math.Max(a.ms, b.ms) / math.Min(a.ms, b.ms)
	for _, k := range []float64{1, 2, 4, 8} {
		if math.Abs(ratio-k)*math.Min(a.ms, b.ms) < 15 {
			return true
		}
	}
	return false
}

func groupLoops(items []loopItem) [][]string {
	out := [][]string{}
	heads := []loopItem{}
	for _, it := range items {
		i := slices.IndexFunc(heads, func(h loopItem) bool { return sameLoop(h, it) })
		if i < 0 {
			heads = append(heads, it)
			out = append(out, []string{it.path})
			continue
		}
		if !slices.Contains(out[i], it.path) {
			out[i] = append(out[i], it.path)
		}
	}
	for _, g := range out {
		sort.Strings(g)
	}
	return out
}

// stemTitle is what stem files of one song share: the name without its stem
// word ("Song (Vocals).wav" → "song"), "" when the name is only the stem word
// or has none.
func stemTitle(path string) string {
	name := strings.ToLower(strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)))
	title := strings.Trim(stemWord.ReplaceAllString(name, ""), " -_.")
	if title == name {
		return ""
	}
	return title
}

var stemWord = regexp.MustCompile(`[ _\-.]*[\[(]?\b(lead vocals?|backing vocals?|vocals?|drums|bass|other|instrumental|guitar|piano)\b[\])]?$|^(vocals?|drums|bass|other|instrumental)$`)
