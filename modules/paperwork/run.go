package paperwork

import (
	"context"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/modules/loopkit/material"
)

var kindFile = map[string]string{
	"map": "how it works", "musicbox": "music box strip", "cards": "solitaire cards",
	"guide": "field guide", "sleeve": "sleeve", "postcard": "postcards",
}

// Run implements core.Module.
func (m *Module) Run(ctx context.Context, job *core.JobContext) error {
	o, err := decode(job.Options)
	if err != nil {
		return err
	}
	ffmpeg, err := job.Tool("ffmpeg")
	if err != nil {
		return err
	}
	set, err := material.Read(job.Inputs)
	if err != nil {
		return err
	}
	if len(set.Sounds) == 0 {
		return core.ValidationError("There are no sounds to print from", nil)
	}
	if o.Title == "" || o.Title == "{name}" {
		piece, _, rest := material.Split(job.Inputs[0])
		o.Title = strings.TrimSpace(piece)
		if o.Title == "" {
			o.Title = rest
		}
		if len(set.Sheets) > 0 && set.Sheets[0].Name != "" {
			o.Title = set.Sheets[0].Name
		}
	}
	job.SetTitle("Drawing " + kindFile[o.Kind] + ": " + o.Title)
	set.Sounds = set.Stems()
	if o.Kind == "musicbox" {
		melodyRole(set.Sounds)
	}
	if err := set.Listen(ctx, job.Scoped(0, 0.7), m.cfg.Work); err != nil {
		return err
	}
	audio := make([]material.PCM, len(set.Sounds))
	for i, x := range set.Sounds {
		job.Progress(0.7+0.2*float64(i)/float64(len(set.Sounds)), "Reading "+x.Name)
		if audio[i], err = material.Decode(ctx, ffmpeg, x.Path, job.TempDir); err != nil {
			return err
		}
	}
	job.Progress(0.92, "Drawing")
	d := &pdfDoc{}
	switch o.Kind {
	case "map":
		drawMap(d, o, set, audio)
	case "musicbox":
		from, notes := tune(set.Sounds)
		holes := punches(notes, from.Track.Key, set.BPM, o.Bars)
		if len(holes) == 0 {
			return core.ValidationError("I couldn't find a tune to punch in those sounds", nil).WithHint("Give it a sung or played melody on its own")
		}
		drawMusicBox(d, o, holes, from.Name, toWhite(from.Track.Key))
	case "cards":
		drawCards(d, o, set, audio)
	case "guide":
		drawGuide(d, o, set, audio)
	case "sleeve":
		err = drawSleeve(d, o, set, audio)
	case "postcard":
		err = drawPostcard(d, o, set, audio)
	}
	if err != nil {
		return err
	}
	if m.cfg.LibraryDir == nil || m.cfg.LibraryDir() == "" {
		return core.Errorf(core.CodeInternal, "No library folder is set")
	}
	dir := filepath.Join(m.cfg.LibraryDir(), OutputSubdir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't make the Print and Fold folder").WithCause(err)
	}
	path := core.UniquePath(dir, export.SafeName(o.Title+" "+kindFile[o.Kind]), ".pdf")
	if err := os.WriteFile(path, d.bytes(), 0o644); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't write the sheet; is the disk full?").WithCause(err)
	}
	if _, err := job.Output(path); err != nil {
		return err
	}
	return job.SetResult(Summary{Title: o.Title, Pages: len(d.pages)})
}

// melodyRole makes sure some part is listened to for its notes: when nothing is
// sung or a lead, the likeliest carrier of a tune is treated as one.
func melodyRole(sounds []material.Sound) {
	for _, x := range sounds {
		if x.Role == arrange.RoleLeadVocal || x.Role == arrange.RoleLead {
			return
		}
	}
	for _, skip := range [][]arrange.Role{{arrange.RoleDrums, arrange.RoleBass, arrange.RoleOneShot, arrange.RoleFX}, {arrange.RoleDrums, arrange.RoleOneShot}} {
		for i := range sounds {
			ok := true
			for _, r := range skip {
				ok = ok && sounds[i].Role != r
			}
			if ok {
				sounds[i].Role = arrange.RoleLead
				return
			}
		}
	}
}
