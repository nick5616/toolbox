package livingpage

import (
	"context"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"html"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/export"
	"toolbox/core/proc"
	"toolbox/modules/loopkit/material"
)

//go:embed page.html
var pageHTML string

// Cell is one stretch of a lane's sound.
type Cell struct {
	At     float64   `json:"at"` // seconds into the lane's audio
	Len    float64   `json:"len"`
	Env    []float64 `json:"env"`
	Name   string    `json:"name"`
	Number int       `json:"number"`
	audio  material.PCM
}

// Lane is one row of the page: a part, a layer or one of the twins.
type Lane struct {
	Name    string  `json:"name"`
	Kind    string  `json:"kind"`
	Cells   []Cell  `json:"cells"`
	Seconds float64 `json:"seconds"`
	Audio   string  `json:"audio"`
}

// Page is what the web page reads.
type Page struct {
	ID       string  `json:"id"`
	Mode     string  `json:"mode"`
	Title    string  `json:"title"`
	To       string  `json:"to"`
	Note     string  `json:"note"`
	Days     int     `json:"days"`
	Seed     int64   `json:"seed"`
	BPM      float64 `json:"bpm"`
	CellBars int     `json:"cellBars"`
	Rate     int     `json:"rate"`
	Lanes    []Lane  `json:"lanes"`
}

func kindOf(x material.Sound) string {
	switch n := strings.ToLower(x.Name); {
	case strings.HasSuffix(n, "calm"):
		return "calm"
	case strings.HasSuffix(n, "tense"):
		return "tense"
	case strings.HasSuffix(n, "danger"):
		return "danger"
	}
	switch x.Role {
	case arrange.RoleDrums, arrange.RoleOneShot, arrange.RoleFX:
		return "drums"
	case arrange.RoleBass:
		return "bass"
	case arrange.RoleLeadVocal, arrange.RoleBackingVocal:
		return "voice"
	case arrange.RoleLead:
		return "lead"
	}
	return "chords"
}

func round(v []float64) []float64 {
	for i := range v {
		v[i] = math.Round(v[i]*100) / 100
	}
	return v
}

func cell(p material.PCM, name string, points int) Cell {
	return Cell{Len: float64(p.Len()) / material.Rate, Env: round(p.Envelope(points)), Name: name, audio: p}
}

// numberOf reads the card number a loop kit put in a name ("07 drums").
func numberOf(name string) int {
	f := strings.Fields(name)
	if len(f) < 2 {
		return 0
	}
	n, err := strconv.Atoi(f[0])
	if err != nil {
		return 0
	}
	return n
}

// shortName drops a card number from a part's name.
func shortName(x material.Sound) string {
	n := x.Name
	if numberOf(n) > 0 {
		n = strings.TrimSpace(n[strings.Index(n, " "):])
	}
	// loose hits carry the kit's name in front
	if i := strings.LastIndex(n, " hit "); i >= 0 {
		n = n[i+5:]
	}
	return n
}

// twins are the two pieces' whole sounds.
func twins(set material.Set, audio map[string]material.PCM) ([]Lane, error) {
	var pieces []string
	by := map[string][]material.Sound{}
	for _, x := range set.Sounds {
		k := x.Piece
		if k == "" {
			k = x.Name
		}
		if _, ok := by[k]; !ok {
			pieces = append(pieces, k)
		}
		by[k] = append(by[k], x)
	}
	slices.Sort(pieces)
	if len(pieces) < 2 {
		return nil, core.ValidationError("The two-slider page needs two pieces", nil).WithHint("Turn Twin on in Grow a path, or give it two songs")
	}
	var out []Lane
	for i, k := range pieces[:2] {
		var whole, parts []material.Sound
		for _, x := range by[k] {
			switch strings.ToLower(x.Name) {
			case "", strings.ToLower(k):
				whole = append([]material.Sound{x}, whole...)
			case "unmastered":
				whole = append(whole, x)
			default:
				parts = append(parts, x)
			}
		}
		var p material.PCM
		if len(whole) > 0 {
			p = audio[whole[0].Path]
		} else {
			for _, x := range parts {
				a := audio[x.Path]
				if a.Len() > p.Len() {
					p = material.PCM{append(p[0], make([]float64, a.Len()-p.Len())...), append(p[1], make([]float64, a.Len()-p.Len())...)}
				}
				for c := range 2 {
					for j, v := range a[c] {
						p[c][j] += v
					}
				}
			}
		}
		out = append(out, Lane{Name: k, Kind: []string{"a", "b"}[i], Cells: []Cell{cell(p, k, 360)}})
	}
	return out, nil
}

// lanes turns the sounds into rows of stretches.
func lanes(mode string, set material.Set, audio map[string]material.PCM, bpm float64) ([]Lane, int, error) {
	if mode == "twin" {
		l, err := twins(set, audio)
		return l, 4, err
	}
	bar := material.BarFrames(bpm)
	var out []Lane
	index := map[string]int{}
	add := func(key, name, kind string, c Cell) {
		i, ok := index[key]
		if !ok {
			i = len(out)
			index[key] = i
			out = append(out, Lane{Name: name, Kind: kind, Cells: []Cell{}})
		}
		out[i].Cells = append(out[i].Cells, c)
	}
	cellBars := 0
	sounds := set.Stems()
	for _, x := range sounds {
		a := audio[x.Path]
		kind := kindOf(x)
		bars := float64(a.Len()) / bar
		if bars <= 16.5 { // already a loop or a hit: one stretch, taken whole
			c := cell(a, shortName(x), 32)
			c.Number = numberOf(x.Name)
			key := kind
			if mode == "game" {
				key = x.Path
			}
			add(key, kind, kind, c)
			if bars >= 0.9 {
				cellBars = max(cellBars, int(math.Round(bars)))
			}
			continue
		}
		keep := 5
		if mode == "toy" {
			keep = 3
		}
		for _, l := range material.Loops(a, x.Track, bpm, 4, keep) {
			add(x.Path, x.Name, kind, cell(l.Audio, fmt.Sprintf("%s %d", x.Name, l.At*4+1), 32))
		}
		cellBars = max(cellBars, 4)
	}
	if len(out) == 0 {
		return nil, 0, core.ValidationError("Those sounds are silent", nil)
	}
	if mode == "game" {
		order := []string{"calm", "tense", "danger"}
		slices.SortStableFunc(out, func(a, b Lane) int { return slices.Index(order, a.Kind) - slices.Index(order, b.Kind) })
		for i := range out {
			out[i].Cells = out[i].Cells[:1]
		}
	}
	if cellBars == 0 {
		cellBars = 4
	}
	return out, min(cellBars, 8), nil
}

// encode writes each lane's stretches end to end as one MP3 inside the page,
// sharing the size budget between them.
func encode(ctx context.Context, job *core.JobContext, ffmpeg string, ls []Lane, maxMB float64) error {
	total := 0.0
	for _, l := range ls {
		for _, c := range l.Cells {
			total += c.Len
		}
	}
	// base64 adds a third
	kbps := int(math.Max(40, math.Min(160, maxMB*8*1024*0.72/math.Max(1, total))))
	kbps = []int{40, 48, 56, 64, 80, 96, 112, 128, 160}[slices.IndexFunc([]int{48, 56, 64, 80, 96, 112, 128, 160, 1 << 30}, func(next int) bool { return kbps < next })]
	for i := range ls {
		job.Progress(0.6+0.35*float64(i)/float64(len(ls)), "Folding in "+ls[i].Name)
		var all material.PCM
		for k := range ls[i].Cells {
			c := &ls[i].Cells[k]
			c.At = float64(all.Len()) / material.Rate
			for s := range 2 {
				all[s] = append(all[s], c.audio[s]...)
			}
		}
		ls[i].Seconds = float64(all.Len()) / material.Rate
		src := filepath.Join(job.TempDir, fmt.Sprintf("lane-%d.wav", i))
		dst := filepath.Join(job.TempDir, fmt.Sprintf("lane-%d.mp3", i))
		// keep the peaks inside what MP3 can carry
		if m := all.Peak(); m > 0.98 {
			all.Gain(0.98 / m)
		}
		if err := material.Write(src, all); err != nil {
			return err
		}
		args := []string{"-hide_banner", "-nostdin", "-v", "error", "-y", "-i", src, "-c:a", "libmp3lame", "-b:a", strconv.Itoa(kbps) + "k"}
		if kbps < 96 {
			args = append(args, "-ac", "1")
		}
		res, err := proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: append(args, dst)})
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return core.Errorf(core.CodeToolFailed, "FFmpeg couldn't squeeze the sound").WithHint(strings.Join(res.StderrTail, "\n")).WithCause(err)
		}
		b, err := os.ReadFile(dst)
		if err != nil {
			return core.Errorf(core.CodeInternal, "Couldn't read the squeezed sound").WithCause(err)
		}
		ls[i].Audio = base64.StdEncoding.EncodeToString(b)
	}
	return nil
}

// Render puts a page's data into the player.
func Render(p Page) (string, error) {
	// json.Marshal escapes < > and &, so nothing in a title can end the script.
	b, err := json.Marshal(p)
	if err != nil {
		return "", fmt.Errorf("page data: %w", err)
	}
	out := strings.Replace(pageHTML, "__TITLE__", html.EscapeString(p.Title), 1)
	return strings.Replace(out, "__DATA__", string(b), 1), nil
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
	title := o.Title
	if title == "" || title == "{name}" {
		title = strings.TrimSuffix(filepath.Base(job.Inputs[0]), filepath.Ext(job.Inputs[0]))
		if len(set.Sheets) > 0 && set.Sheets[0].Name != "" {
			title = set.Sheets[0].Name
		}
	}
	job.SetTitle("Making a page: " + title)
	if err := set.Listen(ctx, job.Scoped(0, 0.4), m.cfg.Work); err != nil {
		return err
	}
	audio := map[string]material.PCM{}
	for i, x := range set.Sounds {
		job.Progress(0.4+0.2*float64(i)/float64(len(set.Sounds)), "Reading "+x.Name)
		a, err := material.Decode(ctx, ffmpeg, x.Path, job.TempDir)
		if err != nil {
			return err
		}
		audio[x.Path] = a
	}
	ls, cellBars, err := lanes(o.Mode, set, audio, set.BPM)
	if err != nil {
		return err
	}
	if err := encode(ctx, job, ffmpeg, ls, o.MaxMB); err != nil {
		return err
	}
	page := Page{
		ID: "tb-" + core.NewID(), Mode: o.Mode, Title: title, To: o.To, Note: o.Note, Days: o.Days, Seed: o.Seed,
		BPM: set.BPM, CellBars: cellBars, Rate: material.Rate, Lanes: ls,
	}
	out, err := Render(page)
	if err != nil {
		return err
	}
	if m.cfg.LibraryDir == nil || m.cfg.LibraryDir() == "" {
		return core.Errorf(core.CodeInternal, "No library folder is set")
	}
	dir := filepath.Join(m.cfg.LibraryDir(), OutputSubdir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't make the Living Pages folder").WithCause(err)
	}
	path := core.UniquePath(dir, export.SafeName(title), ".html")
	if err := os.WriteFile(path, []byte(out), 0o644); err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't write the page; is the disk full?").WithCause(err)
	}
	if _, err := job.Output(path); err != nil {
		return err
	}
	mb := float64(len(out)) / (1 << 20)
	job.Logf("%s: %.1f MB", filepath.Base(path), mb)
	return job.SetResult(Summary{Title: title, MB: mb})
}
