package overprint

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"slices"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/render"
	"toolbox/core/arrange/warp"
	"toolbox/modules/arrangework"
)

// The press: typed methods the Overprint window calls. Each takes the document
// as the window has it and gives back what changed; the window saves.

// Added is what adding files did.
type Added struct {
	Doc    Document `json:"doc"`
	Groups []string `json:"groups"` // new or changed
	Notes  []string `json:"notes"`
}

// AddSongs files songs and stems into groups.
func (s *Service) AddSongs(doc Document, paths []string) (Added, error) {
	for _, p := range paths {
		if !filepath.IsAbs(p) {
			return Added{}, core.ValidationError("Files must have absolute paths", nil)
		}
	}
	d, changed, notes := AddFiles(doc, paths, s.m.origin(context.Background()))
	return Added{Doc: d, Groups: changed, Notes: notes}, nil
}

// AddSounds adds loose sounds (one-shots, loops, risers, textures, tags).
func (s *Service) AddSounds(doc Document, paths []string) Document {
	for _, p := range paths {
		if !filepath.IsAbs(p) || slices.ContainsFunc(doc.Sounds, func(x Sound) bool { return x.Path == p }) {
			continue
		}
		doc.Sounds = append(doc.Sounds, GuessSound(p, s.m.look(p)))
	}
	return doc
}

// Listen queues hearing the given groups (all when none are named) and any
// loose sounds that haven't been heard.
func (s *Service) Listen(doc Document, groups []string) ([]core.Job, error) {
	batches := s.m.batches(context.Background(), doc, groups)
	for _, snd := range doc.Sounds {
		if _, err := os.Stat(snd.Path); err == nil && s.m.look(snd.Path) == nil {
			batches = append(batches, arrangework.PrepareData{Files: []arrangework.PrepareFile{{Path: snd.Path, Role: soundRole(snd)}}})
		}
	}
	out := []core.Job{}
	for _, d := range batches {
		inputs := make([]string, len(d.Files))
		for i, f := range d.Files {
			inputs[i] = f.Path
		}
		jobs, err := s.m.cfg.Work.Submit(inputs, arrangework.ActionPrepare, d)
		if err != nil {
			return out, err
		}
		out = append(out, jobs...)
	}
	return out, nil
}

// Sheet is everything the window needs to draw a document's songs.
type Sheet struct {
	Doc Document `json:"doc"`
	// Tracks is each file's study; Unheard are groups with files still to hear.
	Tracks  []TrackStudy `json:"tracks"`
	Unheard []string     `json:"unheard"`
	Missing []string     `json:"missing"`
}

// Read fills grids, keys and lengths from the cache and draws every file.
func (s *Service) Read(doc Document) Sheet {
	doc, unheard := SyncGroups(doc, s.m.look)
	out := Sheet{Doc: doc, Tracks: []TrackStudy{}, Unheard: unheard, Missing: []string{}}
	miss := func(p string) bool {
		if _, err := os.Stat(p); err == nil {
			return false
		}
		out.Missing = append(out.Missing, p)
		return true
	}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			gone := miss(t.Path)
			var tr *arrange.Track
			if !gone {
				tr = s.m.look(t.Path)
			}
			st := study(g, t, tr)
			st.Missing = gone
			out.Tracks = append(out.Tracks, st)
		}
	}
	for _, snd := range doc.Sounds {
		gone := miss(snd.Path)
		var tr *arrange.Track
		if !gone {
			tr = s.m.look(snd.Path)
		}
		st := study(SongGroup{Grid: snd.Grid}, Track{ID: snd.ID, Path: snd.Path, Role: soundRole(snd)}, tr)
		st.Missing = gone
		out.Tracks = append(out.Tracks, st)
	}
	return out
}

// Registration returns the hits of one song, for the register strips.
func (s *Service) Registration(doc Document, group string) (RegisterData, error) {
	for _, g := range doc.Groups {
		if g.ID == group {
			return RegisterOf(g, s.m.look), nil
		}
	}
	return RegisterData{}, core.Errorf(core.CodeNotFound, "That song isn't on the sheet")
}

// Pulled is a new print and the document holding it.
type Pulled struct {
	Doc   Document `json:"doc"`
	Print Print    `json:"print"`
}

// FirstPrint makes a print from the songs on the sheet, hangs it and opens it.
func (s *Service) FirstPrint(doc Document, seed int64) (Pulled, error) {
	p, err := Pull(doc, s.m.look, PrintOptions{Seed: seed, Words: s.m.words(context.Background())})
	if err != nil {
		return Pulled{}, err
	}
	doc.Prints = append(slices.Clone(doc.Prints), p)
	doc.OpenID = p.ID
	return Pulled{Doc: doc, Print: p}, nil
}

func printIndex(doc Document, id string) (int, error) {
	i := slices.IndexFunc(doc.Prints, func(p Print) bool { return p.ID == id })
	if i < 0 {
		return -1, core.Errorf(core.CodeNotFound, "That print is gone")
	}
	return i, nil
}

// Retune chooses the print's tempo again (0) or sets it, keeping every block on
// the music it was on, and chooses the shifts again.
func (s *Service) Retune(doc Document, id string, bpm float64) (Document, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return doc, err
	}
	p := doc.Prints[i]
	p.Blocks = slices.Clone(p.Blocks)
	group := map[string]SongGroup{}
	role := map[string]arrange.Role{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			group[t.ID], role[t.ID] = g, t.Role
		}
	}
	if bpm == 0 {
		var in []TempoIn
		seen := map[string]int{}
		for _, b := range p.Blocks {
			g, ok := group[b.Source]
			if !ok {
				continue
			}
			k, ok := seen[g.ID]
			if !ok {
				k = len(in)
				seen[g.ID] = k
				in = append(in, TempoIn{BPM: g.Grid.BPM, Host: g.ID == doc.HostID})
			}
			in[k].Voice = in[k].Voice || isVoice(role[b.Source])
		}
		bpm = ChooseTempo(in)
	}
	if bpm < 40 || bpm > 250 || math.IsNaN(bpm) {
		return doc, core.ValidationError("A print runs between 40 and 250 BPM", nil)
	}
	for k := range p.Blocks {
		b := &p.Blocks[k]
		if g, ok := group[b.Source]; ok {
			r := warp.Factor(g.Grid.BPM, bpm) / warp.Factor(g.Grid.BPM, p.BPM)
			b.Offset *= r
			b.LoopBars *= r
		}
	}
	p.BPM = bpm
	m := maker{p: p}
	if doc.KeyMatch == "" {
		m.tune(doc, s.m.look)
	}
	m.p.Reason = retold(m.p.Reason, m.p, Suggest(doc, m.p, s.m.look))
	doc.Prints = slices.Clone(doc.Prints)
	doc.Prints[i] = m.p
	return doc, nil
}

// Press is a print laid out for the mixer, and what's wrong with it.
type Press struct {
	Plan  arrange.SoundPlan `json:"plan"`
	Lanes []render.Lane     `json:"lanes"`
	Notes []string          `json:"notes"`
	// Breaks are the craft floor's broken promises; Missing are files gone;
	// Waiting is how many files still need stretching (they play varispeed).
	Breaks  []arrange.Break `json:"breaks"`
	Missing []string        `json:"missing"`
	Waiting int             `json:"waiting"`
	// Marks are where the twists and the swing did something, for the bed.
	Marks []Mark `json:"marks"`
	// Legs is the tempo map: one leg unless a section has a tempo of its own.
	Legs []Leg `json:"legs"`
	// TwistAt is where every dial of every twist stands, by twist and dial.
	TwistAt map[string]map[string]float64 `json:"twistAt"`
	// Quiet is where blocks are drawn but nothing plays, and which twist does it.
	Quiet []Mark `json:"quiet"`
	// Loud is how loud each track comes out along the print.
	Loud []LaneLoud `json:"loud"`
}

// Plan lays a print out for live playing: exactly the clips an export renders.
func (s *Service) Plan(doc Document, id string) (Press, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return Press{}, err
	}
	return s.press(doc, doc.Prints[i])
}

// press lays one print out; it needn't be on the sheet.
func (s *Service) press(doc Document, p Print) (Press, error) {
	built := BuildScore(doc, p, s.m.look)
	in := s.m.input(p, built)
	in.Mix = true
	res, err := render.Build(in)
	if err != nil {
		return Press{}, err
	}
	out := Press{Plan: res.Plan, Lanes: res.Lanes, Missing: built.Missing, Legs: legsOf(p), Waiting: len(s.m.warps(p, built.Score)), Marks: built.Marks, TwistAt: built.TwistAt}
	out.Loud = loud(p, res.Plan, res.Lanes)
	out.Quiet = quietFrom(p, built, out.Loud)
	out.Plan.Master = masterFor(built.Score.Finish, p.Seed)
	out.Notes = append(append([]string{}, built.Notes...), res.Notes...)
	if out.Waiting > 0 { // the "no copy yet" notes are only true until the warps finish
		out.Notes = append([]string{}, built.Notes...)
	}
	if out.Lanes == nil {
		out.Lanes = []render.Lane{}
	}
	out.Breaks = judge(doc, p, s.m.look, built.Score.Blocks)
	if out.Breaks == nil {
		out.Breaks = []arrange.Break{}
	}
	if out.Missing == nil {
		out.Missing = []string{}
	}
	return out, nil
}

// Warp queues the stretching a print still needs.
func (s *Service) Warp(doc Document, id string) ([]core.Job, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return nil, err
	}
	built := BuildScore(doc, doc.Prints[i], s.m.look)
	return s.m.cfg.Work.SubmitWarps(s.m.warps(doc.Prints[i], built.Score))
}

// SwapStems puts a song's freshly split stems where its whole mix was, on the
// sheet and on every print.
func (s *Service) SwapStems(doc Document, group string, stems []string) (Document, error) {
	gi := slices.IndexFunc(doc.Groups, func(g SongGroup) bool { return g.ID == group })
	if gi < 0 {
		return doc, core.Errorf(core.CodeNotFound, "That song isn't on the sheet")
	}
	return swapStems(doc, gi, stems)
}

func swapStems(doc Document, gi int, stems []string) (Document, error) {
	g := doc.Groups[gi]
	var added []Track
	for _, p := range stems {
		if _, err := os.Stat(p); err != nil {
			continue
		}
		role := GuessRole(p)
		if role == arrange.RoleFullMix || slices.ContainsFunc(g.Tracks, func(t Track) bool { return t.Path == p }) {
			continue
		}
		added = append(added, Track{ID: newID("t"), Path: p, Role: role})
	}
	if len(added) == 0 {
		return doc, core.ValidationError("The splitter didn't leave any stems", nil)
	}
	gone := map[string]float64{}
	var kept []Track
	for _, t := range g.Tracks {
		if t.Role == arrange.RoleFullMix {
			gone[t.ID] = t.OffsetMs
			continue
		}
		kept = append(kept, t)
	}
	for i := range added {
		for _, off := range gone {
			added[i].OffsetMs = off
		}
	}
	doc.Groups = slices.Clone(doc.Groups)
	g.Tracks = append(kept, added...)
	doc.Groups[gi] = g
	doc.Prints = slices.Clone(doc.Prints)
	for pi := range doc.Prints {
		var blocks []arrange.Block
		for _, b := range doc.Prints[pi].Blocks {
			if _, was := gone[b.Source]; !was {
				blocks = append(blocks, b)
				continue
			}
			for _, t := range added {
				c := b
				c.ID, c.Source = b.ID+"-"+t.ID, t.ID
				blocks = append(blocks, c)
			}
		}
		if blocks == nil {
			blocks = []arrange.Block{}
		}
		doc.Prints[pi].Blocks = blocks
	}
	return doc, nil
}

// Relink points every use of a moved file at its new place.
func (s *Service) Relink(doc Document, from, to string) (Document, error) {
	if !filepath.IsAbs(to) {
		return doc, core.ValidationError("Choose the file again", nil)
	}
	if _, err := os.Stat(to); err != nil {
		return doc, core.Errorf(core.CodeNotFound, "That file isn't there")
	}
	doc.Groups = slices.Clone(doc.Groups)
	for i := range doc.Groups {
		doc.Groups[i].Tracks = slices.Clone(doc.Groups[i].Tracks)
		for k := range doc.Groups[i].Tracks {
			if doc.Groups[i].Tracks[k].Path == from {
				doc.Groups[i].Tracks[k].Path = to
			}
		}
	}
	doc.Sounds = slices.Clone(doc.Sounds)
	for i := range doc.Sounds {
		if doc.Sounds[i].Path == from {
			doc.Sounds[i].Path = to
		}
	}
	return doc, nil
}

// StagePicture keeps a PNG the window drew ("print" or "cover", base64) until
// an export takes it, and returns its path.
func (s *Service) StagePicture(kind, data string) (string, error) { return s.m.stage(kind, data) }

// Export queues writing a print to the Library.
func (s *Service) Export(doc Document, id, name string, c ExportChoices) ([]core.Job, error) {
	i, err := printIndex(doc, id)
	if err != nil {
		return nil, err
	}
	built := BuildScore(doc, doc.Prints[i], s.m.look)
	var inputs []string
	for _, src := range built.Score.Sources {
		if !slices.Contains(inputs, src.Path) {
			inputs = append(inputs, src.Path)
		}
	}
	if len(inputs) == 0 {
		return nil, core.ValidationError("There's nothing on this print to export", nil)
	}
	raw, err := json.Marshal(Options{Action: "export", Name: name, Doc: &doc, Print: id, Export: &c})
	if err != nil {
		return nil, core.Errorf(core.CodeInternal, "Couldn't read the options")
	}
	return s.m.cfg.Jobs.Submit(context.Background(), ModuleID, inputs, string(raw))
}
