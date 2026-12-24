// Package render turns a Score into a SoundPlan: blocks, Bloom curves, moves,
// effects and tone become clips, envelopes and inserts for the one mixer
// (frontend/src/blocks/live-audio). It is a pure function of its Input: the
// same input gives the same plan.
package render

import (
	"fmt"
	"hash/fnv"
	"math"
	"sort"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/bloom"
)

// SampleRate of every plan.
const SampleRate = 44100

// Audio is the file a source plays from: the original, or a warped (and
// shifted) copy of it at the score's tempo.
type Audio struct {
	Path string
	// Grid is that file's own grid (a warped file is steady at the score's tempo).
	Grid arrange.Grid
	// Sec is its length. Needed for one-shots; 0 = work it out from the source's bars.
	Sec float64
}

// Saved is a move kept from Jam, in bars.
type Saved struct {
	Bars     float64
	Controls []SavedControl
}

// SavedControl is one control's path: Curve points are 0..1 of the control,
// At in bars from the gesture's start.
type SavedControl struct {
	Control string // "filter", "gain", "mute", "<device>.<param>"
	At      float64
	Bars    float64
	Curve   []arrange.CurvePoint
}

// Input is everything a plan is made from. Only Score is required.
type Input struct {
	Score arrange.Score
	// Tracks are the prepared analyses by source ID (harmony comes from them).
	Tracks map[string]*arrange.Track
	// Audio returns the file to play for a source shifted by so many semitones;
	// ok false means "no such copy": the original is used, unshifted.
	Audio func(sourceID string, shift float64) (Audio, bool)
	// Stages returns the Bloom stages grown from an audio file (nil = none).
	Stages func(audioPath string) *bloom.Set
	// Saved resolves arrange.MoveSaved.
	Saved func(ref string) (Saved, bool)
	// Parts are the stretches of a piece whose tempo changes, in order; Score
	// is then only what they have in common.
	Parts []Stretch
	// Dry leaves out inserts, colouring moves, ducking and tone.
	Dry bool
	// Chains are devices a source's lanes carry the whole way through, after
	// whatever its blocks put on them, by source ID.
	Chains map[string][]Chain
	// Pump, 0..1, is how far everything but the voices and one-shots ducks when
	// the drums hit.
	Pump float64
	// Stems and Mix say which files the render should give back.
	Stems bool
	Mix   bool
}

// Chain is one device of a source's own chain. ID stays the same across edits,
// so the mixer carries its sound over.
type Chain struct {
	ID, Device string
	Off        bool
	// Params are real values; missing = default.
	Params map[string]float64
}

// Lane says what a plan lane is, for stems.
type Lane struct {
	ID     string `json:"id"`
	Part   string `json:"part"`   // "lead-vocal", "drums", …
	Source string `json:"source"` // Source ID
	Group  string `json:"group"`
	Name   string `json:"name"` // the source's name
}

// Result is a plan and what's worth telling.
type Result struct {
	Plan  arrange.SoundPlan
	Lanes []Lane
	// Notes are plain sentences about things that couldn't be done as asked.
	Notes []string
	// Files is every audio file the plan reads that isn't a source itself.
	Missing []string
}

type builder struct {
	in     Input
	barSec float64
	score  *arrange.Score
	res    Result
	srcs   map[string]*arrange.Source
	bufIDs map[string]string
	lanes  map[string]*lane
	order  []string
	noted  map[string]bool
}

type lane struct {
	info  Lane
	role  arrange.Role
	leave bool
	clips []arrange.SoundClip
	ins   []arrange.SoundInsert
	busy  []busy
	src   int // index of the source in the score, for ties
}

type busy struct {
	from, to float64 // bars
	inserts  bool
}

// Build makes the plan.
func Build(in Input) (Result, error) {
	if len(in.Parts) > 0 {
		return buildParts(in)
	}
	s := &in.Score
	if !(s.TempoBPM >= 20 && s.TempoBPM <= 400) {
		return Result{}, core.ValidationError("This piece has no tempo", nil)
	}
	b := &builder{
		in: in, score: s, barSec: 240 / s.TempoBPM,
		srcs: map[string]*arrange.Source{}, bufIDs: map[string]string{}, lanes: map[string]*lane{}, noted: map[string]bool{},
	}
	for i := range s.Sources {
		b.srcs[s.Sources[i].ID] = &s.Sources[i]
	}
	blocks := append([]arrange.Block(nil), s.Blocks...)
	sort.SliceStable(blocks, func(i, j int) bool {
		if blocks[i].Bar != blocks[j].Bar {
			return blocks[i].Bar < blocks[j].Bar
		}
		return blocks[i].ID < blocks[j].ID
	})
	b.res.Plan = arrange.SoundPlan{
		Version: arrange.SoundPlanVersion, SampleRate: SampleRate, TempoBPM: s.TempoBPM, Seed: s.Seed,
		Buffers: []arrange.SoundBuffer{}, Lanes: []arrange.SoundLane{}, Master: []arrange.SoundInsert{},
		Events: []arrange.SoundEvent{}, Chords: []arrange.SoundChord{},
		Stems: in.Stems, Mix: in.Mix, Dry: in.Dry,
	}
	end := s.Bars * b.barSec
	for i := range blocks {
		bl := &blocks[i]
		if bl.Muted || bl.Bars <= 0 {
			continue
		}
		if math.IsNaN(bl.Bar+bl.Bars) || bl.Bar < -1e-9 || bl.Bars > 4096 {
			return Result{}, core.ValidationError("A block sits outside the song", nil)
		}
		src := b.srcs[bl.Source]
		if src == nil {
			return Result{}, core.ValidationError("A block has no sound", nil).WithCause(fmt.Errorf("block %s: unknown source %s", bl.ID, bl.Source))
		}
		end = math.Max(end, (bl.Bar+bl.Bars)*b.barSec)
		b.block(bl, src)
	}
	if !in.Dry {
		b.tone()
	}
	b.chords()
	for _, id := range b.order {
		l := b.lanes[id]
		if len(l.clips) == 0 {
			continue
		}
		sort.SliceStable(l.clips, func(i, j int) bool { return l.clips[i].AtSec < l.clips[j].AtSec })
		for i := range l.clips {
			c := &l.clips[i]
			c.ID = fmt.Sprintf("%s:%d", id, i)
			end = math.Max(end, c.AtSec+c.Sec) // tails are never cut
		}
		sl := arrange.SoundLane{ID: id, Name: l.info.Name, Clips: l.clips, Inserts: l.ins, Duck: []arrange.SoundDuck{}}
		if !in.Dry && !l.leave {
			for _, c := range in.Chains[l.info.Source] {
				if x, ok := b.insert(c.ID, c.Device, 0, 0, c.Params, nil); ok {
					x.Off = c.Off
					sl.Inserts = append(sl.Inserts, x)
				}
			}
		}
		if sl.Inserts == nil {
			sl.Inserts = []arrange.SoundInsert{}
		}
		if src := b.srcs[l.info.Source]; src != nil && src.Swing > 0 {
			sl.SwingSlice = b.barSec / 16
			if src.SwingGrid == 8 {
				sl.SwingSlice = b.barSec / 8
			}
			sl.Swing = math.Min(1, src.Swing) / 3 * sl.SwingSlice
		}
		b.res.Plan.Lanes = append(b.res.Plan.Lanes, sl)
		b.res.Lanes = append(b.res.Lanes, l.info)
	}
	if !in.Dry {
		b.duck()
		b.pump(in.Pump)
	}
	b.res.Plan.Seconds = end
	return b.res, nil
}

func (b *builder) note(format string, args ...any) {
	msg := fmt.Sprintf(format, args...)
	if !b.noted[msg] {
		b.noted[msg] = true
		b.res.Notes = append(b.res.Notes, msg)
	}
}

func (b *builder) buffer(path string) string {
	if id, ok := b.bufIDs[path]; ok {
		return id
	}
	id := fmt.Sprintf("b%d", len(b.bufIDs))
	b.bufIDs[path] = id
	b.res.Plan.Buffers = append(b.res.Plan.Buffers, arrange.SoundBuffer{ID: id, Path: path})
	return id
}

// Part is the stem a source's sound belongs to.
func Part(s arrange.Source) string {
	if s.Lane != "" {
		return s.Lane
	}
	if s.Role != "" {
		return string(s.Role)
	}
	return string(arrange.RoleMusic)
}

// lane finds a free lane for a block: blocks of one source share a lane unless
// they overlap and one of them puts devices on it.
func (b *builder) lane(bl *arrange.Block, src *arrange.Source, inserts bool) *lane {
	part := bl.Lane
	if part == "" {
		part = Part(*src)
	}
	for n := 1; ; n++ {
		id := part + "/" + src.ID
		if n > 1 {
			id = fmt.Sprintf("%s#%d", id, n)
		}
		l := b.lanes[id]
		if l == nil {
			index := 0
			for i := range b.score.Sources {
				if b.score.Sources[i].ID == src.ID {
					index = i
				}
			}
			l = &lane{info: Lane{ID: id, Part: part, Source: src.ID, Group: src.Group, Name: src.Name}, role: src.Role, leave: src.LeaveAs, src: index}
			b.lanes[id] = l
			b.order = append(b.order, id)
		}
		free := true
		for _, u := range l.busy {
			if (inserts || u.inserts) && bl.Bar < u.to-1e-9 && bl.Bar+bl.Bars > u.from+1e-9 {
				free = false
				break
			}
		}
		if free {
			l.busy = append(l.busy, busy{bl.Bar, bl.Bar + bl.Bars, inserts})
			return l
		}
	}
}

func hash(parts ...any) uint64 {
	h := fnv.New64a()
	fmt.Fprint(h, parts...)
	return h.Sum64()
}

func dbToGain(db float64) float64 {
	if db <= -90 {
		return 0
	}
	return math.Pow(10, db/20)
}

// valueAt reads a curve: linear between points, held outside them.
func valueAt(c []arrange.CurvePoint, at, none float64) float64 {
	if len(c) == 0 {
		return none
	}
	if at <= c[0].At {
		return c[0].V
	}
	for i := 1; i < len(c); i++ {
		if at <= c[i].At {
			a, z := c[i-1], c[i]
			if z.At <= a.At {
				return z.V
			}
			return a.V + (z.V-a.V)*(at-a.At)/(z.At-a.At)
		}
	}
	return c[len(c)-1].V
}

func sortedCurve(c []arrange.CurvePoint) []arrange.CurvePoint {
	out := append([]arrange.CurvePoint(nil), c...)
	sort.SliceStable(out, func(i, j int) bool { return out[i].At < out[j].At })
	return out
}
