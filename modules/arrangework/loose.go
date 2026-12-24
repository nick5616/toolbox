package arrangework

// Loose sounds: what a producer would keep out of every song put into a tool,
// cut in the background after listening. It is a module of its own so that it
// waits behind everything she is waiting for, one file at a time.

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/labels"
	"toolbox/core/arrange/loose"
	"toolbox/core/arrange/tracks"
	"toolbox/core/deps"
)

// LooseModuleID is the hidden module that cuts loose sounds.
const LooseModuleID = "loose-work"

// LooseFile is a file to take loose sounds from.
type LooseFile struct {
	Path string `json:"path"`
	// Role is a hint; "" is guessed from the name.
	Role arrange.Role `json:"role"`
	// Song names the folder; "" is the file's own name.
	Song string `json:"song"`
}

type looseData struct {
	Files []LooseFile `json:"files"`
	More  bool        `json:"more"`
}

// LooseConfig is where loose sounds go.
type LooseConfig struct {
	StateDir string
	Library  func() string
}

// Loose is the module.
type Loose struct {
	m   *Module
	cfg LooseConfig
}

// NewLoose builds it beside the work module.
func NewLoose(m *Module, cfg LooseConfig) *Loose { return &Loose{m: m, cfg: cfg} }

// Descriptor implements core.Module.
func (l *Loose) Descriptor() core.Descriptor {
	return core.Descriptor{
		ID: LooseModuleID, Name: "Loose sounds", Icon: "scissors", Category: core.CategoryAudio,
		Tagline: "Cuts loose sounds out of your songs", Status: core.StatusReady,
		Accepts: core.Accepts{Any: true}, Hidden: true, Quiet: true, NotAStep: true, Beside: true, MaxConcurrent: 1, Order: 999,
	}
}

func (l *Loose) store() *loose.Store { return loose.Shared(l.cfg.StateDir) }

// Root is the Library's folder of loose sounds.
func (l *Loose) Root() string { return filepath.Join(l.cfg.Library(), loose.Folder) }

// Validate implements core.Module.
func (l *Loose) Validate(inputs []string, options json.RawMessage) error {
	var d looseData
	if err := json.Unmarshal(options, &d); err != nil || len(d.Files) == 0 {
		return core.ValidationError("Choose a sound first", nil)
	}
	for _, f := range d.Files {
		if !filepath.IsAbs(f.Path) || !slices.Contains(inputs, f.Path) {
			return core.ValidationError("Files must have absolute paths", nil)
		}
	}
	return nil
}

func looseRole(r arrange.Role) string {
	switch r {
	case arrange.RoleDrums:
		return loose.Drums
	case arrange.RoleBass:
		return loose.Low
	case arrange.RoleLeadVocal, arrange.RoleBackingVocal:
		return loose.Vocals
	case arrange.RoleMusic, arrange.RoleLead, arrange.RoleTexture, arrange.RoleInstrumental:
		return loose.Music
	case arrange.RoleFX, arrange.RoleOneShot:
		return "" // already a loose sound
	}
	return loose.Mix
}

// busy says whether anything she is waiting for is queued or running.
func (l *Loose) busy() bool {
	list, err := l.m.Cfg.Jobs.List(context.Background(), core.JobFilter{ModuleID: ModuleID, Statuses: []core.JobStatus{core.JobQueued, core.JobRunning}, Limit: 1})
	return err == nil && len(list) > 0
}

// wait lets everything else go first.
func (l *Loose) wait(ctx context.Context) error {
	for quiet := 0; quiet < 3; {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(700 * time.Millisecond):
		}
		if l.busy() {
			quiet = 0
		} else {
			quiet++
		}
	}
	return nil
}

func heardOf(t *arrange.Track) loose.Heard {
	var h loose.Heard
	if t == nil {
		return h
	}
	h.HitsMs, h.Chords = t.HitsMs, t.Chords
	for _, p := range t.Phrases {
		h.Sung = append(h.Sung, loose.Span{StartMs: p.StartMs, EndMs: p.EndMs})
	}
	for _, w := range t.Words {
		h.Words = append(h.Words, loose.Span{StartMs: w.StartMs, EndMs: w.EndMs, Text: w.Text})
	}
	g := t.Grid
	switch {
	case g.Problem == "no-beat":
	case len(g.BarsMs) > 1:
		h.BarsMs = g.BarsMs
	case g.BPM > 0:
		bar := 240000 / g.BPM
		for at := g.FirstMs; at <= t.DurationMs+1; at += bar {
			h.BarsMs = append(h.BarsMs, at)
		}
	}
	return h
}

// Run implements core.Module.
func (l *Loose) Run(ctx context.Context, job *core.JobContext) error {
	var d looseData
	if err := json.Unmarshal(job.Options, &d); err != nil {
		return core.ValidationError("Choose a sound first", nil)
	}
	ffmpeg, err := job.Tool(deps.FFmpeg)
	if err != nil {
		return err
	}
	made := 0
	for i, f := range d.Files {
		job.SetTitle("Cutting loose sounds from " + filepath.Base(f.Path))
		if err := l.wait(ctx); err != nil {
			return err
		}
		n, err := l.cut(ctx, ffmpeg, f, d.More)
		if err != nil {
			if errors.Is(err, context.Canceled) {
				return err
			}
			job.Logf("%s: %v", filepath.Base(f.Path), err)
		}
		made += n
		job.Progress(float64(i+1)/float64(len(d.Files)), "Cut")
	}
	return job.SetResult(map[string]int{"made": made})
}

func (l *Loose) cut(ctx context.Context, ffmpeg string, f LooseFile, more bool) (int, error) {
	key, err := l.m.Tracks().Key(f.Path)
	if err != nil {
		return 0, err
	}
	st := l.store()
	had, ok := st.Get(key)
	if ok && !more {
		return 0, nil
	}
	if f.Role == "" {
		f.Role = tracks.GuessRole(f.Path)
	}
	role := looseRole(f.Role)
	if role == "" {
		return 0, nil
	}
	t, err := l.m.Tracks().Track(f.Path)
	if err != nil {
		return 0, err
	}
	a, err := loose.Decode(ctx, ffmpeg, f.Path)
	if err != nil {
		return 0, err
	}
	var prints [][]float64
	var taken []float64
	for _, s := range append(slices.Clone(had.Sounds), had.Gone...) {
		prints, taken = append(prints, s.Print), append(taken, s.Sec)
	}
	cuts := loose.Pick(loose.Find(a.Mono(), a.Rate, role, heardOf(t)), a.Rate, role == loose.Mix, prints, taken)
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	song := f.Song
	if ok && had.Song != "" {
		song = had.Song
	}
	if song == "" {
		song = labels.Shared(l.cfg.StateDir).Of(f.Path, strings.TrimSuffix(filepath.Base(f.Path), filepath.Ext(f.Path)))
	}
	sounds, err := loose.Save(l.Root(), song, a, cuts)
	// what was written is remembered even when the last one failed
	if serr := st.Add(loose.Set{Key: key, Source: f.Path, Song: song, Role: role}, sounds); serr != nil && err == nil {
		err = serr
	}
	return len(sounds), err
}

// inLoose says a file is one of the loose sounds: they are never cut again.
func (l *Loose) inLoose(path string) bool {
	rel, err := filepath.Rel(l.Root(), path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator))
}
