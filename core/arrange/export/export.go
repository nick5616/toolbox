// Package export writes a finished piece to the Library (SPEC "Export"): the
// mastered mix, the unmastered mix that is the exact sum of the stems, stems by
// part and by source, dry stems, MIDI and the session sheet. All three music
// tools export through Run.
package export

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/midi"
	"toolbox/core/arrange/render"
)

// Options say what to write and where.
type Options struct {
	// Dir is the tool's Library folder (<library>/Horizon); Name the piece's.
	Dir  string `json:"dir"`
	Name string `json:"name"`
	// Mix formats of the mastered mix: "wav" (24-bit), "flac", "mp3" (320k).
	// Empty = wav. The unmastered mix is always written.
	Mix         []string `json:"mix"`
	Stems       bool     `json:"stems"`       // by part
	SourceStems bool     `json:"sourceStems"` // one per song and part
	DryStems    bool     `json:"dryStems"`    // by part, without devices or ducking
	StemFormat  string   `json:"stemFormat"`  // "wav" (default) or "flac"
	MIDI        bool     `json:"midi"`
	Sheet       bool     `json:"sheet"`
	AskUsed     bool     `json:"askUsed"`
	// TargetLUFS matches a neighbour (the host song or the ghost); 0 = the
	// finish's own level.
	TargetLUFS float64 `json:"targetLufs"`
	// GroupNames names the songs for source stems ("Song A vocals").
	GroupNames map[string]string `json:"groupNames"`
	// Drums are generated drum hits for the MIDI file, besides one-shot blocks.
	Drums []DrumHit `json:"drums"`
	// Songs are the songs of a set, for its track list; Hosts says who leads a
	// section, by section ID.
	Songs []SheetSong       `json:"songs"`
	Hosts map[string]string `json:"hosts"`
	// Now is the date in the folder's name (zero = today).
	Now time.Time `json:"-"`
}

// DrumHit is one generated hit.
type DrumHit struct {
	Bar   float64 `json:"bar"`
	Pitch int     `json:"pitch"` // General MIDI
}

// Kinds of written files.
const (
	KindMix        = "mix"
	KindUnmastered = "unmastered"
	KindStem       = "stem"
	KindSourceStem = "source-stem"
	KindDryStem    = "dry-stem"
	KindMIDI       = "midi"
	KindSheet      = "sheet"
)

// File is one written file.
type File struct {
	Path string `json:"path"`
	Kind string `json:"kind"`
	Name string `json:"name"` // the part or source, for stems
	from []string
}

// Result is what was written.
type Result struct {
	Dir        string  `json:"dir"`
	Files      []File  `json:"files"`
	Seconds    float64 `json:"seconds"`
	LUFS       float64 `json:"lufs"`
	TruePeakDB float64 `json:"truePeakDb"`
	// TrimDB is the headroom taken off the stems and unmastered mix (≤ 0).
	TrimDB float64         `json:"trimDb"`
	Breaks []arrange.Break `json:"breaks"`
	Notes  []string        `json:"notes"`
	// Lanes are the lanes as they were played, one float WAV each by lane ID,
	// before the finish. They live in the job's scratch folder, so only until it
	// ends.
	Lanes map[string]string `json:"-"`
}

var mixFormats = map[string]bool{"wav": true, "flac": true, "mp3": true}

func (o *Options) normalise() error {
	if !filepath.IsAbs(o.Dir) {
		return core.ValidationError("There's no folder to export to", nil)
	}
	if len(o.Mix) == 0 {
		o.Mix = []string{"wav"}
	}
	for _, f := range o.Mix {
		if !mixFormats[f] {
			return core.ValidationError("The mix can be WAV, FLAC or MP3", nil)
		}
	}
	if o.StemFormat == "" {
		o.StemFormat = "wav"
	}
	if o.StemFormat != "wav" && o.StemFormat != "flac" {
		return core.ValidationError("Stems can be WAV or FLAC", nil)
	}
	if o.TargetLUFS > 0 || o.TargetLUFS < -40 {
		return core.ValidationError("The loudness target is out of range", nil)
	}
	if o.Now.IsZero() {
		o.Now = time.Now()
	}
	return nil
}

// SafeName makes a file name out of a piece's or sound's name.
func SafeName(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || strings.ContainsRune(`<>:"/\|?*`, r) {
			return ' '
		}
		return r
	}, s)
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > 80 {
		s = string(r[:80])
	}
	s = strings.Trim(s, " .")
	upper := strings.ToUpper(strings.SplitN(s, ".", 2)[0])
	switch {
	case s == "":
		return "untitled"
	case upper == "CON" || upper == "PRN" || upper == "AUX" || upper == "NUL",
		len(upper) == 4 && (strings.HasPrefix(upper, "COM") || strings.HasPrefix(upper, "LPT")) && upper[3] >= '0' && upper[3] <= '9':
		return "_" + s
	}
	return s
}

// Tempo writes a tempo the way file names carry it: "128bpm".
func Tempo(bpm float64) string {
	return strconv.FormatFloat(math.Round(bpm*100)/100, 'f', -1, 64) + "bpm"
}

func partName(p string) string { return strings.ReplaceAll(p, "-", " ") }

type group struct {
	name  string
	lanes []string
	from  []string
}

// groups sorts the plan's lanes into stems.
func groups(lanes []render.Lane, key func(render.Lane) string, paths map[string]string) []*group {
	byName := map[string]*group{}
	var out []*group
	for _, l := range lanes {
		k := key(l)
		g := byName[k]
		if g == nil {
			g = &group{name: k}
			byName[k] = g
			out = append(out, g)
		}
		g.lanes = append(g.lanes, l.ID)
		if p := paths[l.Source]; p != "" && !contains(g.from, p) {
			g.from = append(g.from, p)
		}
	}
	order := func(n string) int {
		for i, r := range arrange.Roles {
			if strings.HasPrefix(n, partName(string(r))) {
				return i
			}
		}
		return len(arrange.Roles)
	}
	sort.SliceStable(out, func(i, j int) bool { return order(out[i].name) < order(out[j].name) })
	return out
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

// sum reads the lanes chunk by chunk and hands each group's sum to fn.
func sum(ctx context.Context, lanes map[string]string, gs []*group, fn func(g int, l, r []float64) error, done func() error) error {
	const chunk = 1 << 16
	readers := map[string]*wav.Reader{}
	defer func() {
		for _, r := range readers {
			r.Close()
		}
	}()
	frames := 0
	for id, p := range lanes {
		r, err := wav.Open(p)
		if err != nil {
			return err
		}
		readers[id] = r
		frames = max(frames, r.Frames)
	}
	l, r := make([]float64, chunk), make([]float64, chunk)
	data := map[string][2][]float64{}
	for id := range readers {
		data[id] = [2][]float64{make([]float64, chunk), make([]float64, chunk)}
	}
	for at := 0; at < frames; at += chunk {
		if err := ctx.Err(); err != nil {
			return err
		}
		n := min(chunk, frames-at)
		for id, rd := range readers {
			d := data[id]
			got := 0
			for got < n {
				k, err := rd.Read(d[0][got:n], d[1][got:n])
				if err != nil {
					return err
				}
				if k == 0 {
					break
				}
				got += k
			}
			clear(d[0][got:n])
			clear(d[1][got:n])
		}
		for gi, g := range gs {
			clear(l[:n])
			clear(r[:n])
			for _, id := range g.lanes {
				d, ok := data[id]
				if !ok {
					return core.Errorf(core.CodeInternal, "A stem didn't render").WithHint(id)
				}
				for i := range n {
					l[i] += d[0][i]
					r[i] += d[1][i]
				}
			}
			if err := fn(gi, l[:n], r[:n]); err != nil {
				return err
			}
		}
		if done != nil {
			if err := done(); err != nil {
				return err
			}
		}
	}
	return nil
}

type rendered struct {
	lanes   map[string]string
	part    []*group
	source  []*group
	peak    float64
	sampleR int
}

func peaks(ctx context.Context, lanes map[string]string, gs []*group, mixes int) (float64, error) {
	peak := 0.0
	var ml, mr []float64
	n := 0
	err := sum(ctx, lanes, gs, func(g int, l, r []float64) error {
		if g == 0 {
			ml, mr = append(ml[:0], make([]float64, len(l))...), append(mr[:0], make([]float64, len(r))...)
		}
		for i := range l {
			peak = max(peak, math.Abs(l[i]), math.Abs(r[i]))
			if g < mixes {
				ml[i] += l[i]
				mr[i] += r[i]
			}
		}
		n = len(l)
		return nil
	}, func() error {
		for i := range n {
			peak = max(peak, math.Abs(ml[i]), math.Abs(mr[i]))
		}
		return nil
	})
	return peak, err
}

// stemHeadroom keeps the 24-bit files from clipping.
const stemHeadroom = 0.985

// Run renders the piece and writes it. The job gets every file as an output,
// with lineage to the sounds it was made from.
func Run(ctx context.Context, job *core.JobContext, in render.Input, host arrange.AudioHost, ffmpeg string, o Options) (Result, error) {
	res := Result{Files: []File{}, Breaks: []arrange.Break{}, Notes: []string{}, LUFS: -120}
	if err := o.normalise(); err != nil {
		return res, err
	}
	if ffmpeg == "" {
		return res, core.ErrDependencyMissing("ffmpeg", "FFmpeg")
	}
	if host == nil {
		return res, core.Errorf(core.CodeInternal, "There's nothing to render with")
	}
	if err := host.HostError(); err != nil {
		return res, err
	}
	score := in.Score
	in.Stems, in.Mix, in.Dry = true, false, false
	job.Progress(core.IndeterminateProgress, "Laying out the piece")
	plan, err := render.Build(in)
	if err != nil {
		return res, err
	}
	res.Notes = append(res.Notes, plan.Notes...)
	if len(plan.Plan.Lanes) == 0 {
		return res, core.ValidationError("There's nothing to export: nothing in the piece makes a sound", nil)
	}
	for _, b := range plan.Plan.Buffers {
		if _, err := os.Stat(b.Path); err != nil {
			return res, core.Errorf(core.CodeNotFound, "A sound has moved or been deleted").WithHint(b.Path)
		}
	}
	paths := map[string]string{}
	var inputs []string
	for _, s := range score.Sources {
		paths[s.ID] = s.Path
		for _, l := range plan.Lanes {
			if l.Source == s.ID && !contains(inputs, s.Path) {
				inputs = append(inputs, s.Path)
			}
		}
	}

	job.Progress(0.05, "Rendering")
	out, err := host.RenderSound(ctx, job.Scoped(0.05, 0.5), plan.Plan)
	if err != nil {
		return res, err
	}
	res.Lanes = out.Stems
	byPart := func(l render.Lane) string { return partName(l.Part) }
	bySource := func(l render.Lane) string {
		who := l.Name
		if l.Group != "" {
			who = l.Group
			if n := o.GroupNames[l.Group]; n != "" {
				who = n
			}
		}
		if who == "" {
			who = l.Source
		}
		// A song's stems say which part; a sound of your own keeps its name.
		if part := partName(l.Part); l.Group != "" && !strings.Contains(strings.ToLower(who), part) {
			who += " " + part
		}
		return who
	}
	parts := groups(plan.Lanes, byPart, paths)
	var sources []*group
	if o.SourceStems {
		sources = groups(plan.Lanes, bySource, paths)
	}
	peak, err := peaks(ctx, out.Stems, append(append([]*group{}, parts...), sources...), len(parts))
	if err != nil {
		return res, err
	}

	var dry arrange.SoundResult
	var dryParts []*group
	if o.DryStems {
		job.Progress(0.5, "Rendering dry stems")
		din := in
		din.Dry = true
		dp, err := render.Build(din)
		if err != nil {
			return res, err
		}
		if dry, err = host.RenderSound(ctx, job.Scoped(0.5, 0.65), dp.Plan); err != nil {
			return res, err
		}
		dryParts = groups(dp.Lanes, byPart, paths)
		p, err := peaks(ctx, dry.Stems, dryParts, len(dryParts))
		if err != nil {
			return res, err
		}
		peak = max(peak, p)
	}
	trim := 1.0
	if peak > stemHeadroom {
		trim = stemHeadroom / peak
	}
	res.TrimDB = 20 * math.Log10(trim)

	// Everything is written aside and moved into place in one step.
	if err := os.MkdirAll(o.Dir, 0o755); err != nil {
		return res, core.ValidationError("The Library folder can't be written to", nil).WithCause(err)
	}
	tmp, err := os.MkdirTemp(o.Dir, ".export-*")
	if err != nil {
		return res, fmt.Errorf("create export folder: %w", err)
	}
	defer os.RemoveAll(tmp)
	work, err := os.MkdirTemp(job.TempDir, "export-*")
	if err != nil {
		return res, fmt.Errorf("create scratch folder: %w", err)
	}
	defer os.RemoveAll(work)
	w := &writer{ctx: ctx, job: job, ffmpeg: ffmpeg, dir: tmp, work: work, base: SafeName(o.Name) + " " + Tempo(score.TempoBPM), rate: plan.Plan.SampleRate, used: map[string]bool{}}

	job.Progress(0.65, "Writing stems")
	unmastered := filepath.Join(tmp, w.base+" unmastered.wav")
	if err := w.stems(out.Stems, parts, sources, trim, unmastered, o); err != nil {
		return res, err
	}
	w.add(unmastered, KindUnmastered, "", inputs)
	if o.DryStems {
		if err := w.write(dry.Stems, dryParts, trim, "Stems/Dry", KindDryStem, " dry", "", o.StemFormat); err != nil {
			return res, err
		}
	}

	job.Progress(0.75, "Mastering")
	mastered, err := w.master(unmastered, score.Finish, o.TargetLUFS)
	if err != nil {
		return res, err
	}
	res.TruePeakDB, res.LUFS = floor.TruePeakDB(mastered), floor.LUFS(mastered)
	res.Seconds = float64(len(mastered.L)) / float64(mastered.Rate)
	if err := w.mixes(mastered, o.Mix, inputs); err != nil {
		return res, err
	}

	job.Progress(0.9, "Checking it over")
	check := floor.Render{Mix: mastered, Plan: plan.Plan, Target: o.TargetLUFS, Off: score.OnPurpose}
	for _, f := range w.files {
		if f.Kind == KindStem && (f.Name == "drums" || f.Name == "bass") && filepath.Ext(f.Path) == ".wav" {
			a, err := floor.ReadAudio(f.Path)
			if err != nil {
				return res, err
			}
			check.Stems = append(check.Stems, a)
		}
	}
	res.Breaks = floor.Measure(check).Breaks

	if o.MIDI {
		p := filepath.Join(tmp, w.base+".mid")
		if err := os.WriteFile(p, midiFile(score, plan.Plan, o.Drums).Bytes(), 0o644); err != nil {
			return res, fmt.Errorf("write MIDI: %w", err)
		}
		w.add(p, KindMIDI, "", inputs)
	}
	if o.Sheet {
		sh := sheet(score, o, res, plan, w.files)
		b, err := json.MarshalIndent(sh, "", "  ")
		if err != nil {
			return res, fmt.Errorf("session sheet: %w", err)
		}
		for ext, data := range map[string][]byte{".json": b, ".txt": []byte(sh.text())} {
			p := filepath.Join(tmp, w.base+ext)
			if err := os.WriteFile(p, data, 0o644); err != nil {
				return res, fmt.Errorf("write session sheet: %w", err)
			}
			w.add(p, KindSheet, "", inputs)
		}
	}
	if err := ctx.Err(); err != nil {
		return res, err
	}
	dir, err := moveInto(tmp, o.Dir, SafeName(o.Name)+" "+o.Now.Format("2006-01-02"))
	if err != nil {
		return res, err
	}
	res.Dir = dir
	sort.SliceStable(w.files, func(i, j int) bool { return rank(w.files[i].Kind) < rank(w.files[j].Kind) })
	for _, f := range w.files {
		rel, err := filepath.Rel(tmp, f.Path)
		if err != nil {
			return res, fmt.Errorf("export paths: %w", err)
		}
		f.Path = filepath.Join(dir, rel)
		res.Files = append(res.Files, f)
		if _, err := job.OutputFrom(f.Path, f.from...); err != nil {
			return res, err
		}
	}
	job.Progress(1, "Done")
	return res, nil
}

func rank(kind string) int {
	for i, k := range []string{KindMix, KindUnmastered, KindStem, KindSourceStem, KindDryStem, KindMIDI, KindSheet} {
		if k == kind {
			return i
		}
	}
	return 99
}

// moveInto renames from to a new folder under dir, never over an existing one.
func moveInto(from, dir, name string) (string, error) {
	for i := 1; i < 1000; i++ {
		to := filepath.Join(dir, name)
		if i > 1 {
			to = fmt.Sprintf("%s (%d)", to, i)
		}
		if _, err := os.Lstat(to); err == nil {
			continue
		} else if !errors.Is(err, fs.ErrNotExist) {
			return "", fmt.Errorf("export folder: %w", err)
		}
		if err := os.Chmod(from, 0o755); err != nil {
			return "", fmt.Errorf("export folder: %w", err)
		}
		if err := os.Rename(from, to); err != nil {
			return "", fmt.Errorf("save the export: %w", err)
		}
		return to, nil
	}
	return "", core.ValidationError("There are too many exports with this name", nil)
}

func midiFile(s arrange.Score, plan arrange.SoundPlan, drums []DrumHit) midi.File {
	beat := func(sec float64) float64 { return sec * s.TempoBPM / 60 }
	f := midi.File{BPM: s.TempoBPM}
	for _, sec := range s.Sections {
		f.Markers = append(f.Markers, midi.Marker{Beat: sec.Bar * 4, Text: sec.Name})
	}
	chords := midi.Track{Name: "Chords"}
	for i, c := range plan.Chords {
		end := beat(plan.Seconds)
		if i+1 < len(plan.Chords) {
			end = beat(plan.Chords[i+1].Sec)
		} else {
			end = math.Min(end, s.Bars*4)
		}
		for _, n := range c.Notes {
			chords.Notes = append(chords.Notes, midi.Note{Beat: beat(c.Sec), Beats: end - beat(c.Sec), Pitch: n, Velocity: 80})
		}
	}
	f.Tracks = append(f.Tracks, chords)
	hits := append([]DrumHit(nil), drums...)
	names := map[string]arrange.Source{}
	for _, src := range s.Sources {
		names[src.ID] = src
	}
	for _, b := range s.Blocks {
		src := names[b.Source]
		if b.Muted || src.Role != arrange.RoleOneShot {
			continue
		}
		pitch := midi.Perc
		for _, k := range []struct {
			word  string
			pitch int
		}{{"kick", midi.Kick}, {"snare", midi.Snare}, {"clap", midi.Clap}, {"hat", midi.Hat}} {
			if strings.Contains(strings.ToLower(src.Name), k.word) {
				pitch = k.pitch
				break
			}
		}
		every := b.LoopBars
		if !b.Loop || every <= 0 {
			every = math.Inf(1)
		}
		for at := 0.0; at < b.Bars; at += every {
			hits = append(hits, DrumHit{Bar: b.Bar + at, Pitch: pitch})
		}
	}
	if len(hits) > 0 {
		sort.Slice(hits, func(i, j int) bool { return hits[i].Bar < hits[j].Bar })
		t := midi.Track{Name: "Drums", Channel: midi.DrumChannel}
		for _, h := range hits {
			t.Notes = append(t.Notes, midi.Note{Beat: h.Bar * 4, Beats: 0.25, Pitch: h.Pitch, Velocity: 100})
		}
		f.Tracks = append(f.Tracks, t)
	}
	return f
}
