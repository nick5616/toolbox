package overprint

// The Ableton project: a print as a set she can go on working on. Every clip
// reads a whole tempo-fitted copy of a stem, so its edges drag open. A lane is
// only rendered when it has something Live can't show (effects, swing, a tape
// stop, a reversed stretch).

import (
	"context"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/als"
	"toolbox/core/arrange/export"
	"toolbox/core/arrange/export/wav"
	"toolbox/core/arrange/labels"
	"toolbox/core/arrange/render"
	"toolbox/core/arrange/warp"
	"toolbox/core/deps"
	"toolbox/core/proc"
	"toolbox/modules/arrangework"
)

// abletonProject is what was written.
type abletonProject struct {
	Dir   string
	Set   string
	Notes []string
}

type setLane struct {
	source    string
	heard     []arrange.SoundClip
	muted     []arrange.SoundClip
	rendered  bool
	laneIDs   []string
	perLane   map[string][]arrange.SoundClip
	blocks    [][2]float64 // heard blocks, seconds
	role      arrange.Role
	group     string
	name      string
	part      string
	order     int
	planPaths map[string]string // buffer ID to path
}

type setWriter struct {
	ctx     context.Context
	m       *Module
	dir     string // the project folder
	samples map[string]als.Sample
	taken   map[string]bool
}

const inProject = "Samples/Imported"

// ableton writes "<name> Project" into out: the set and every sound it uses.
// played are lanes the export has already rendered, by lane ID: the same score
// through the same mixer, so they aren't played again.
func (m *Module) ableton(ctx context.Context, job *core.JobContext, doc Document, p Print, name, out string, played map[string]string) (res abletonProject, err error) {
	tmpl, err := als.FindTemplate(m.cfg.StateDir)
	if err != nil {
		return res, err
	}
	if tmpl == nil {
		return res, core.ValidationError("Choose a Live set of yours first: any set with a sound on an audio track", nil)
	}
	built := BuildScore(doc, p, m.look)
	if len(built.Missing) > 0 {
		return res, core.Errorf(core.CodeNotFound, "A sound has moved or been deleted: %s", filepath.Base(built.Missing[0]))
	}
	heard := built.Score
	all, silent := heard, heard
	all.Blocks, silent.Blocks = slices.Clone(heard.Blocks), nil
	for i, b := range all.Blocks {
		if b.Muted {
			b.Muted = false
			all.Blocks[i] = b
			silent.Blocks = append(silent.Blocks, b)
		}
	}
	if len(all.Blocks) == 0 {
		return res, core.ValidationError("There's nothing on this print to put in a set", nil)
	}
	// A track that is printed with its effects or swing needs no copy of its
	// whole recording at this tempo; only the ones Live plays itself do.
	legs := legsOf(p)
	first := m.input(p, Built{Score: heard, Tracks: built.Tracks})
	hp, err := render.Build(first)
	if err != nil {
		return res, err
	}
	plain := all
	plain.Blocks, plain.Sources = nil, nil
	for _, s := range all.Sources {
		printed := false
		for i, pl := range hp.Plan.Lanes {
			printed = printed || hp.Lanes[i].Source == s.ID && (len(legs) > 1 || needsRender(pl))
		}
		if printed && !slices.ContainsFunc(silent.Blocks, func(b arrange.Block) bool { return b.Source == s.ID }) {
			continue
		}
		plain.Sources = append(plain.Sources, s)
		for _, b := range all.Blocks {
			if b.Source == s.ID {
				plain.Blocks = append(plain.Blocks, b)
			}
		}
	}
	in, err := m.wholeInput(ctx, job, plain, all)
	if err != nil {
		return res, err
	}
	in.Tracks = built.Tracks
	in.Score = heard
	if len(legs) < 2 {
		if hp, err = render.Build(in); err != nil {
			return res, err
		}
	}
	var mp render.Result
	if len(silent.Blocks) > 0 {
		in.Score = silent
		if mp, err = render.Build(in); err != nil {
			return res, err
		}
	}

	// One entry per sound, in the sheet's order.
	lanes := map[string]*setLane{}
	var order []*setLane
	at := func(source string) *setLane {
		l := lanes[source]
		if l == nil {
			l = &setLane{source: source, planPaths: map[string]string{}}
			lanes[source] = l
			order = append(order, l)
		}
		return l
	}
	gather := func(r render.Result, prefix string, muted bool) {
		paths := map[string]string{}
		for _, b := range r.Plan.Buffers {
			paths[b.ID] = b.Path
		}
		for i, pl := range r.Plan.Lanes {
			l := at(r.Lanes[i].Source)
			for _, c := range pl.Clips {
				l.planPaths[prefix+c.Buffer] = paths[c.Buffer]
				c.Buffer = prefix + c.Buffer
				if muted {
					l.muted = append(l.muted, c)
				} else {
					l.heard = append(l.heard, c)
				}
			}
			if !muted {
				l.laneIDs = append(l.laneIDs, pl.ID)
				if l.perLane == nil {
					l.perLane = map[string][]arrange.SoundClip{}
				}
				l.perLane[pl.ID] = pl.Clips
				if len(legs) > 1 || needsRender(pl) {
					l.rendered = true
				}
			}
		}
	}
	gather(hp, "h", false)
	for _, b := range heard.Blocks {
		if l := lanes[b.Source]; l != nil && !b.Muted {
			l.blocks = append(l.blocks, [2]float64{secAt(legs, b.Bar), secAt(legs, b.Bar+b.Bars)})
		}
	}
	if len(silent.Blocks) > 0 {
		gather(mp, "m", true)
	}

	// The folder: never over an earlier one.
	base := export.SafeName(name) + " Project"
	dir := filepath.Join(out, base)
	for n := 2; ; n++ {
		if _, err := os.Lstat(dir); err != nil {
			break
		}
		dir = filepath.Join(out, fmt.Sprintf("%s (%d)", base, n))
	}
	if err := os.MkdirAll(filepath.Join(dir, filepath.FromSlash(inProject)), 0o755); err != nil {
		return res, core.ValidationError("The Library folder can't be written to", nil).WithCause(err)
	}
	defer func() {
		if err != nil {
			_ = os.RemoveAll(dir) // only what was made here
		}
	}()
	if err := os.MkdirAll(filepath.Join(dir, "Ableton Project Info"), 0o755); err != nil {
		return res, core.ValidationError("The Library folder can't be written to", nil).WithCause(err)
	}
	w := &setWriter{ctx: ctx, m: m, dir: dir, samples: map[string]als.Sample{}, taken: map[string]bool{}}

	stems, err := m.renderLanes(ctx, job, hp, order, played)
	if err != nil {
		return res, err
	}
	res.Dir = dir
	project, notes, err := w.project(doc, p, order, stems)
	if err != nil {
		return res, err
	}
	res.Set = filepath.Join(dir, export.SafeName(name)+".als")
	if err := tmpl.Write(res.Set, project); err != nil {
		return res, err
	}
	if len(legs) > 1 {
		notes = append(notes, fmt.Sprintf("The tempo changes along this print. A Live set has one, %.4g BPM here, so its bars only line up in the sections at that tempo; everything still plays when it should.", p.BPM))
	}
	res.Notes = notes
	if err := os.WriteFile(filepath.Join(dir, "Read me.txt"), []byte(readMe(p, built, hp, notes)), 0o644); err != nil {
		return res, fmt.Errorf("write the read me: %w", err)
	}
	return res, nil
}

// wholeInput is a render input whose tempo-fitted copies are of whole files,
// not only the stretch in use, so a clip's edges can be dragged open. plain is the
// part of the score Live plays itself; the rest keeps the copies it has.
func (m *Module) wholeInput(ctx context.Context, job *core.JobContext, plain, score arrange.Score) (render.Input, error) {
	work := m.cfg.Work
	specs := arrangework.WarpSpecs(plain)
	whole := map[string]warp.Spec{}
	var list []warp.Spec
	for _, s := range specs {
		s.From, s.To = 0, 0
		k := fmt.Sprintf("%s|%.3f", s.Path, s.Shift)
		if _, ok := whole[k]; !ok {
			whole[k] = s
			list = append(list, s)
		}
	}
	if len(list) > 0 {
		if err := work.Warp(ctx, job, list); err != nil {
			return render.Input{}, err
		}
	}
	in := work.RenderInput(score)
	rest := in.Audio
	byID := map[string]arrange.Source{}
	for _, s := range score.Sources {
		byID[s.ID] = s
	}
	in.Audio = func(id string, shift float64) (render.Audio, bool) {
		s := byID[id]
		if spec, ok := whole[fmt.Sprintf("%s|%.3f", s.Path, math.Round(shift*1000)/1000)]; ok && s.Bars > 0 {
			if key, err := work.Tracks().Key(s.Path); err == nil {
				if r, ok := warp.Lookup(work.Cfg.CacheDir, key, spec); ok {
					return render.Audio{Path: r.Path, Grid: r.Grid, Sec: r.Sec}, true
				}
			}
		}
		return rest(id, shift)
	}
	return in, nil
}

// nearly is how far from its own speed a clip may run and still be Live's to
// play: the warp's tolerance.
const nearly = 0.005

// needsRender says a lane does something a Live clip can't show. The automatic
// bass carving (":low:") and the dip under the voice are left out instead, so
// the stems stay the real ones.
func needsRender(l arrange.SoundLane) bool {
	if l.Swing > 0 {
		return true
	}
	for _, in := range l.Inserts {
		if !in.Off && !strings.Contains(in.ID, ":low:") {
			return true
		}
	}
	for _, c := range l.Clips {
		// a hair off tempo is said with the warp markers; a real change of speed isn't
		if c.Reverse || math.Abs(c.Rate-1) > nearly {
			return true
		}
	}
	return false
}

// renderLanes plays the lanes Live can't show through the mixer, one file per
// lane (effects and swing in, the finish out).
func (m *Module) renderLanes(ctx context.Context, job *core.JobContext, hp render.Result, lanes []*setLane, played map[string]string) (map[string]string, error) {
	want := map[string]bool{}
	for _, l := range lanes {
		if l.rendered {
			for _, id := range l.laneIDs {
				want[id] = true
			}
		}
	}
	if len(want) == 0 {
		return nil, nil
	}
	if len(played) > 0 {
		have := true
		for id := range want {
			have = have && played[id] != ""
		}
		if have {
			return played, nil
		}
	}
	sub := hp.Plan
	sub.Lanes, sub.Master, sub.Stems, sub.Mix = nil, []arrange.SoundInsert{}, true, false
	// a lane others are dipped under has to be there to be heard
	keys := map[string]bool{}
	for _, l := range hp.Plan.Lanes {
		if want[l.ID] {
			for _, d := range l.Duck {
				keys[d.Key] = true
			}
		}
	}
	for _, l := range hp.Plan.Lanes {
		if want[l.ID] || keys[l.ID] {
			sub.Lanes = append(sub.Lanes, l)
		}
	}
	if err := m.cfg.Host.HostError(); err != nil {
		return nil, err
	}
	out, err := m.cfg.Host.RenderSound(ctx, job, sub)
	if err != nil {
		return nil, err
	}
	for id := range want {
		if out.Stems[id] == "" {
			return nil, core.Errorf(core.CodeInternal, "A track with effects didn't render")
		}
	}
	return out.Stems, nil
}

// sample copies a sound into the project, once.
func (w *setWriter) sample(path, title string) (als.Sample, error) {
	if s, ok := w.samples[path]; ok {
		return s, nil
	}
	ext := strings.ToLower(filepath.Ext(path))
	sec, rate, ok := wav.Length(path)
	if !ok {
		ext = ".wav"
	}
	stem := export.SafeName(title)
	name := stem + ext
	for n := 2; w.taken[strings.ToLower(name)]; n++ {
		name = fmt.Sprintf("%s %d%s", stem, n, ext)
	}
	w.taken[strings.ToLower(name)] = true
	s := als.Sample{File: filepath.Join(w.dir, filepath.FromSlash(inProject), name), RelPath: inProject + "/" + name, Seconds: sec, Rate: rate}
	if ok {
		if err := copyFile(path, s.File); err != nil {
			return s, fmt.Errorf("copy a sound into the project: %w", err)
		}
	} else {
		// Live reads WAV, FLAC and AIFF the way we do; anything else is decoded here.
		if w.m.cfg.Resolve == nil {
			return s, core.ErrDependencyMissing("ffmpeg", "FFmpeg")
		}
		ffmpeg, err := w.m.cfg.Resolve(w.ctx, deps.FFmpeg)
		if err != nil {
			return s, err
		}
		if _, err := proc.Run(w.ctx, proc.Spec{Path: ffmpeg, Args: []string{"-hide_banner", "-nostdin", "-v", "error", "-n", "-i", path, "-vn", "-c:a", "pcm_s24le", s.File}}); err != nil {
			return s, core.Errorf(core.CodeToolFailed, "%s couldn't be turned into a WAV", filepath.Base(path)).WithCause(err)
		}
		if s.Seconds, s.Rate, ok = wav.Length(s.File); !ok {
			return s, core.Errorf(core.CodeToolFailed, "%s couldn't be turned into a WAV", filepath.Base(path))
		}
	}
	w.samples[path] = s
	return s, nil
}

// names are what each sound is called in the set: her label, else song and part.
func (w *setWriter) names(doc Document, lanes []*setLane) {
	named := labels.Shared(w.m.cfg.StateDir)
	n := 0
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			n++
			for _, l := range lanes {
				if l.source == t.ID {
					l.order, l.group, l.role, l.part = n, g.ID, t.Role, roleWord(t.Role)
					l.name = named.Of(t.Path, g.Name+" · "+l.part)
				}
			}
		}
	}
	for _, s := range doc.Sounds {
		n++
		for _, l := range lanes {
			if l.source == s.ID {
				l.order, l.role, l.part = n, soundRole(s), ""
				l.name = named.Of(s.Path, baseStem(s.Path))
			}
		}
	}
}

func warpModeFor(r arrange.Role) int {
	switch {
	case isVoice(r):
		return als.WarpComplexPro
	case r == arrange.RoleDrums, r == arrange.RoleOneShot:
		return als.WarpBeats
	}
	return als.WarpComplex
}

func dB(v float64) float64 {
	if v <= -90 {
		return 0
	}
	return math.Pow(10, v/20)
}

func (w *setWriter) project(doc Document, p Print, lanes []*setLane, stems map[string]string) (als.Project, []string, error) {
	out := als.Project{Tempo: p.BPM}
	notes := []string{}
	for _, s := range p.Sections {
		out.Locators = append(out.Locators, als.Locator{Beat: s.Bar * 4, Name: s.Name})
	}
	w.names(doc, lanes)
	sort.SliceStable(lanes, func(i, j int) bool { return lanes[i].order < lanes[j].order })
	groups, colors := map[string]int{}, map[string]int{}
	for _, g := range doc.Groups {
		colors[g.ID] = als.Colors[len(colors)%len(als.Colors)]
		if slices.ContainsFunc(lanes, func(l *setLane) bool { return l.group == g.ID }) {
			out.Groups = append(out.Groups, als.NewGroup{Name: g.Name, Color: colors[g.ID]})
			groups[g.ID] = len(out.Groups)
		}
	}
	beat := p.BPM / 60
	level := map[string]float64{}
	for _, g := range doc.Groups {
		for _, t := range g.Tracks {
			level[t.ID] = t.GainDB + laneMix(p, t.ID).GainDB
		}
	}
	for _, s := range doc.Sounds {
		level[s.ID] = s.GainDB + laneMix(p, s.ID).GainDB
	}
	for _, l := range lanes {
		color, ok := colors[l.group]
		if !ok {
			color = als.Colors[len(colors)%len(als.Colors)]
		}
		fader := math.Min(dB(level[l.source]), als.MaxFader)
		if fader <= 0 {
			fader = 1
		}
		mode := warpModeFor(l.role)
		var clips []als.NewClip
		var line []als.Point
		make1 := func(c arrange.SoundClip, disabled bool) error {
			smp, err := w.sample(l.planPaths[c.Buffer], l.name)
			if err != nil {
				return err
			}
			for _, part := range liveClips(c) {
				gain := part.level
				if len(part.line) > 0 {
					// a drawn shape: the clip is left at unity and the fader follows it
					gain = 1
					if !disabled {
						from, to := part.from*beat, part.to*beat
						line = append(line, als.Point{Beat: from, V: fader})
						for _, pt := range part.line {
							line = append(line, als.Point{Beat: pt.Sec * beat, V: pt.V})
						}
						line = append(line, als.Point{Beat: to, V: fader})
					}
				} else {
					gain /= fader
				}
				smpCopy := smp
				if c.Rate > 0 && math.Abs(c.Rate-1) > 1e-6 {
					smpCopy.BPM = p.BPM / c.Rate
				}
				clips = append(clips, als.NewClip{
					Name: l.name, StartBeat: part.from * beat, EndBeat: part.to * beat, OffsetSec: part.in,
					Gain: gain, FadeIn: part.fadeIn * beat, FadeOut: part.fadeOut * beat,
					Disabled: disabled, WarpMode: mode, Sample: &smpCopy,
				})
			}
			return nil
		}
		if l.rendered {
			fader = 1 // the level is in the sound
			for _, id := range l.laneIDs {
				smp, err := w.sample(stems[id], l.name+" (with effects)")
				if err != nil {
					return out, nil, err
				}
				for _, sp := range spansOf(l.blocks, l.perLane[id]) {
					end := math.Min(sp[1], smp.Seconds)
					if end-sp[0] < 0.01 {
						continue
					}
					smpCopy := smp
					clips = append(clips, als.NewClip{Name: l.name, StartBeat: sp[0] * beat, EndBeat: end * beat, OffsetSec: sp[0], WarpMode: mode, Sample: &smpCopy})
				}
			}
			notes = append(notes, fmt.Sprintf("%s has effects or swing Live can't show, so its clips play a printed copy of the whole track. The plain stem is in %s.", l.name, inProject))
			for _, c := range l.heard {
				if _, err := w.sample(l.planPaths[c.Buffer], l.name); err != nil {
					return out, nil, err
				}
			}
		} else {
			for _, c := range l.heard {
				if err := make1(c, false); err != nil {
					return out, nil, err
				}
			}
		}
		// a track with nothing heard is muted; otherwise its quiet clips are off
		mutedTrack := len(l.heard) == 0
		for _, c := range l.muted {
			if err := make1(c, !mutedTrack); err != nil {
				return out, nil, err
			}
		}
		sort.SliceStable(line, func(i, j int) bool { return line[i].Beat < line[j].Beat })
		for i, lane := range sideBySide(clips, beat) {
			nt := als.NewTrack{Name: l.name, Color: color, Clips: lane, Volume: fader, Muted: mutedTrack, Group: groups[l.group]}
			if i > 0 {
				nt.Name = fmt.Sprintf("%s %d", l.name, i+1)
			}
			if i == 0 {
				nt.Automation = line
			}
			nt.Sample = *lane[0].Sample
			out.Tracks = append(out.Tracks, nt)
		}
	}
	if len(out.Tracks) == 0 {
		return out, nil, core.ValidationError("There's nothing on this print to put in a set", nil)
	}
	return out, notes, nil
}

// spansOf are a printed lane's clips, in seconds: the blocks it plays, apart
// where they only touch, one where they overlap, the last reaching to the end
// of what rings on.
func spansOf(blocks [][2]float64, clips []arrange.SoundClip) (out [][2]float64) {
	end := 0.0
	for _, c := range clips {
		end = math.Max(end, c.AtSec+c.Sec)
	}
	sorted := slices.Clone(blocks)
	slices.SortFunc(sorted, func(a, b [2]float64) int {
		switch {
		case a[0] < b[0]:
			return -1
		case a[0] > b[0]:
			return 1
		}
		return 0
	})
	for _, sp := range sorted {
		if !slices.ContainsFunc(clips, func(c arrange.SoundClip) bool { return c.AtSec < sp[1]-0.03 && c.AtSec+c.Sec > sp[0]+0.03 }) {
			continue
		}
		if n := len(out); n > 0 && sp[0] < out[n-1][1]-1e-6 {
			out[n-1][1] = math.Max(out[n-1][1], sp[1])
			continue
		}
		out = append(out, sp)
	}
	if n := len(out); n > 0 && end > out[n-1][1]+0.05 {
		out[n-1][1] = end
	}
	return out
}

// liveClip is one clip as Live can hold it, in seconds.
type liveClip struct {
	from, to, in    float64
	level           float64
	fadeIn, fadeOut float64
	line            []arrange.SoundPoint // timeline seconds; set when fades can't say it
}

// liveClips turns a mixer clip into Live's: a loop becomes one clip a pass, a
// silence in the middle becomes a cut, and the gain over it becomes a level and
// two fades where it can.
func liveClips(c arrange.SoundClip) (out []liveClip) {
	const quiet = 1e-4
	env := c.Env
	if len(env) == 0 {
		env = []arrange.SoundPoint{{Sec: 0, V: 1}}
	}
	at := func(t float64) float64 {
		if t <= env[0].Sec {
			return env[0].V
		}
		for i := 1; i < len(env); i++ {
			if t <= env[i].Sec {
				a, z := env[i-1], env[i]
				if z.Sec <= a.Sec {
					return z.V
				}
				return a.V + (z.V-a.V)*(t-a.Sec)/(z.Sec-a.Sec)
			}
		}
		return env[len(env)-1].V
	}
	rate := c.Rate
	if rate <= 0 {
		rate = 1
	}
	// the silent stretches long enough to be a cut
	var holes [][2]float64
	for i := 1; i < len(env); i++ {
		a, z := env[i-1], env[i]
		if a.V <= quiet && z.V <= quiet && z.Sec-a.Sec > 0.02 {
			holes = append(holes, [2]float64{a.Sec, z.Sec})
		}
	}
	holes = append(holes, [2]float64{c.Sec, c.Sec})
	start := 0.0
	for _, h := range holes {
		from, to := start, math.Min(h[0], c.Sec)
		start = math.Max(start, h[1])
		if to-from < 0.005 {
			continue
		}
		// the passes of a loop
		for t := from; t < to-1e-6; {
			in, end := c.InSec+t*rate, to
			if c.LoopSec > 0 {
				into := math.Mod(t*rate, c.LoopSec)
				if c.LoopSec-into < 1e-6 {
					into = 0
				}
				in, end = c.InSec+into, math.Min(to, t+(c.LoopSec-into)/rate)
			}
			if x, ok := liveShape(env, at, t, end); ok {
				x.from, x.to, x.in = c.AtSec+t, c.AtSec+end, in
				for i := range x.line {
					x.line[i].Sec += c.AtSec
				}
				out = append(out, x)
			}
			t = end
		}
	}
	return out
}

func liveShape(env []arrange.SoundPoint, at func(float64) float64, from, to float64) (liveClip, bool) {
	pts := []arrange.SoundPoint{{Sec: from, V: at(from)}}
	for _, p := range env {
		if p.Sec > from+1e-9 && p.Sec < to-1e-9 {
			pts = append(pts, p)
		}
	}
	pts = append(pts, arrange.SoundPoint{Sec: to, V: at(to)})
	top := 0.0
	for _, p := range pts {
		top = math.Max(top, p.V)
	}
	if top <= 1e-4 {
		return liveClip{}, false
	}
	full := func(v float64) bool { return v >= top*0.99 }
	i, j := 0, len(pts)-1
	for !full(pts[i].V) {
		i++
	}
	for !full(pts[j].V) {
		j--
	}
	// level between, a rise from nothing before and a fall to nothing after
	plain := !slices.ContainsFunc(pts[i:j+1], func(p arrange.SoundPoint) bool { return !full(p.V) })
	if i > 0 {
		plain = plain && pts[0].V < top*0.1
		for k := 1; k <= i; k++ {
			plain = plain && pts[k].V >= pts[k-1].V-1e-9
		}
	}
	if j < len(pts)-1 {
		plain = plain && pts[len(pts)-1].V < top*0.1
		for k := j + 1; k < len(pts); k++ {
			plain = plain && pts[k].V <= pts[k-1].V+1e-9
		}
	}
	x := liveClip{level: top}
	if plain {
		x.fadeIn, x.fadeOut = pts[i].Sec-from, to-pts[j].Sec
	} else {
		x.line = pts
	}
	return x, true
}

// sideBySide puts clips that would cover each other on further tracks: a Live
// track plays one clip at a time. The mixer's few milliseconds of crossfade are
// trimmed off instead.
func sideBySide(clips []als.NewClip, beatsPerSec float64) [][]als.NewClip {
	slices.SortStableFunc(clips, func(a, b als.NewClip) int {
		switch {
		case a.Disabled != b.Disabled && b.Disabled:
			return -1
		case a.Disabled != b.Disabled:
			return 1
		case a.StartBeat < b.StartBeat:
			return -1
		case a.StartBeat > b.StartBeat:
			return 1
		}
		return 0
	})
	short := 0.03 * beatsPerSec
	var out [][]als.NewClip
next:
	for _, c := range clips {
		for i, lane := range out {
			clear := true
			for k := range lane {
				o := &out[i][k]
				over := math.Min(o.EndBeat, c.EndBeat) - math.Max(o.StartBeat, c.StartBeat)
				if over > 1e-7 && !(over <= short && o.StartBeat < c.StartBeat) {
					clear = false
					break
				}
			}
			if !clear {
				continue
			}
			for k := range lane {
				if o := &out[i][k]; o.StartBeat < c.StartBeat && o.EndBeat > c.StartBeat {
					o.EndBeat = c.StartBeat
				}
			}
			out[i] = append(out[i], c)
			continue next
		}
		out = append(out, []als.NewClip{c})
	}
	for _, lane := range out {
		sort.SliceStable(lane, func(i, j int) bool { return lane[i].StartBeat < lane[j].StartBeat })
	}
	return out
}

func readMe(p Print, built Built, hp render.Result, notes []string) string {
	lines := []string{p.Name, "",
		"Open the .als in Live. Keep this folder together: every sound it uses is inside it.",
		"Each clip reads a whole stem at this tempo, so drag its edges to bring more of it in.", ""}
	lines = append(lines, "Not in the set:",
		"- The finish on the whole mix (the limiter, and the loudness of the exported mix). Add your own on the Main track.")
	if slices.ContainsFunc(hp.Plan.Lanes, func(l arrange.SoundLane) bool { return len(l.Duck) > 0 || len(l.Inserts) > 0 }) {
		lines = append(lines, "- The automatic low cut under the bass and kick, and the dip under the voice, on tracks that play the plain stem.")
	}
	lines = append(lines, "- Nothing holds the peaks down in the set. If the Main meter goes red, pull the Main fader down a few dB.")
	for _, n := range append(slices.Clone(notes), append(built.Notes, hp.Notes...)...) {
		lines = append(lines, "- "+n)
	}
	return strings.Join(lines, "\r\n") + "\r\n"
}
