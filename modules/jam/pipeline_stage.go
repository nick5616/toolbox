package jam

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/core/arrange/tracks"
)

// "Set the stage": the files become the channels of a new Jam, and the
// sections of the session sheet that came with them become its four hot cues.

// cueWorthy ranks the sections a hand would want to jump to.
func cueWorthy(name string) int {
	n := strings.ToLower(name)
	for i, w := range []string{"drop", "hook", "gold", "break", "bridge", "verse", "mix out", "way out"} {
		if strings.Contains(n, w) {
			return i
		}
	}
	return 20
}

// fitStage keeps as many files as the stage has channels: drums, bass and
// voices first, and says what stayed off.
func fitStage(job *core.JobContext, files []string) []string {
	if len(files) <= MaxChannels {
		return files
	}
	rank := func(p string) int {
		switch tracks.GuessRole(filepath.Base(p)) {
		case arrange.RoleDrums:
			return 0
		case arrange.RoleBass:
			return 1
		case arrange.RoleLeadVocal, arrange.RoleBackingVocal:
			return 2
		}
		return 3
	}
	sorted := slices.Clone(files)
	slices.SortStableFunc(sorted, func(a, b string) int { return rank(a) - rank(b) })
	for _, p := range sorted[MaxChannels:] {
		job.Logf("Jam has eight channels: left %s off", filepath.Base(p))
	}
	return sorted[:MaxChannels]
}

// cuesFrom picks up to four sections and returns them in song order.
func cuesFrom(sections []export.SheetSection) []Cue {
	got := slices.Clone(sections)
	slices.SortStableFunc(got, func(a, b export.SheetSection) int { return cueWorthy(a.Name) - cueWorthy(b.Name) })
	if len(got) > 4 {
		got = got[:4]
	}
	slices.SortStableFunc(got, func(a, b export.SheetSection) int { return int(math.Round(a.From - b.From)) })
	out := []Cue{}
	for i, s := range got {
		out = append(out, Cue{Slot: i, Bar: math.Max(0, s.From-1), Name: s.Name})
	}
	return out
}

func (m *Module) runStage(ctx context.Context, job *core.JobContext, o Options) error {
	var sheet export.Sheet
	var files []string
	for _, p := range job.Inputs {
		if strings.EqualFold(filepath.Ext(p), ".json") {
			b, err := os.ReadFile(p)
			if err != nil {
				return core.Errorf(core.CodeNotFound, "The session sheet has gone")
			}
			if err := json.Unmarshal(b, &sheet); err != nil {
				return core.ValidationError(filepath.Base(p)+" isn't a session sheet", nil)
			}
			continue
		}
		files = append(files, p)
	}
	if len(files) == 0 {
		return core.ValidationError("There are no sounds to put on the stage", nil)
	}
	files = fitStage(job, files)
	job.SetTitle("Setting the stage")
	heard, err := m.prepared(ctx, job.Scoped(0, 0.8), files)
	if err != nil {
		return err
	}
	name := cleanName(o.Name)
	if name == "" || name == "{name}" {
		name = cleanName(sheet.Name)
	}
	if name == "" {
		name = cleanName(stemName(files[0]))
	}
	doc := NewDocument()
	doc.TempoBPM = sheet.TempoBPM
	doc.Key = sheet.Key
	for i, p := range files {
		t := heard[i]
		if doc.TempoBPM <= 0 {
			doc.TempoBPM = t.Grid.BPM
		}
		if doc.Key == "" && tracks.GuessRole(p) != arrange.RoleDrums {
			doc.Key = t.Key
		}
		grid := t.Grid
		if sheet.TempoBPM > 0 {
			// Exported stems start at bar 1 and run at the sheet's tempo.
			grid = arrange.Grid{BPM: sheet.TempoBPM, Steady: true, Confirmed: true, Confidence: 1}
		}
		role := tracks.GuessRole(p)
		if role == "" {
			role = arrange.RoleMusic
		}
		doc.Channels = append(doc.Channels, Channel{
			ID: fmt.Sprintf("c%d", i+1), Name: channelName(p, sheet), Path: p, Role: role, Side: "a", Grid: grid,
		})
	}
	if doc.TempoBPM <= 0 {
		doc.TempoBPM = 120
	}
	cues := cuesFrom(sheet.Sections)
	doc.HotCues = map[string][]Cue{"a": cues}
	start := 0.0
	for i, s := range sheet.Sections {
		doc.Sections = append(doc.Sections, arrange.Section{ID: fmt.Sprintf("s%d", i), Name: s.Name, Bar: s.From - 1, Bars: s.Bars})
		start += s.Bars
	}
	info, err := m.docs.Create(ctx, name, doc)
	if err != nil {
		return err
	}
	var b strings.Builder
	fmt.Fprintf(&b, "%s: on the stage in Jam\n%g BPM %s\n\n", name, doc.TempoBPM, doc.Key)
	for i, c := range cues {
		fmt.Fprintf(&b, "Hot cue %d  bar %-4g %s\n", i+1, c.Bar+1, c.Name)
	}
	if len(cues) == 0 {
		b.WriteString("No sections came with these sounds, so the four hot cues are yours to set.\n")
	}
	b.WriteString("\nChannels\n")
	for _, c := range doc.Channels {
		fmt.Fprintf(&b, "  %s\n", c.Name)
	}
	lib, err := m.exportDir(name)
	if err != nil {
		return err
	}
	path := core.UniquePath(lib, name+" hot cues", ".txt")
	if err := os.WriteFile(path, []byte(b.String()), 0o644); err != nil {
		return internal(err, "Couldn't write the hot cue list")
	}
	if _, err := job.OutputFrom(path, files...); err != nil {
		return err
	}
	return job.SetResult(StepSummary{Title: name, BPM: doc.TempoBPM, Project: info.ID, Roles: map[string]string{path: "cues"}})
}

// channelName drops the piece name and tempo an export puts before the part.
func channelName(p string, sheet export.Sheet) string {
	n := stemName(p)
	if sheet.Name != "" {
		n = strings.TrimPrefix(n, export.SafeName(sheet.Name)+" "+export.Tempo(sheet.TempoBPM)+" ")
	}
	return n
}
