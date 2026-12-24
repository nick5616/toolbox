package jam

// Send to Horizon: the jumps, loops and mutes of a performance become a path,
// a list of arrange.Block over the same sounds, one stretch per channel
// wherever it played straight through.
//
// The file ("<name> path.json") is what Horizon opens:
//
//	{"kind":"toolbox.jam.path","version":1,"name":…,"tempoBpm":…,
//	 "sources":[arrange.Source…],"blocks":[arrange.Block…]}
//
// A block's Bar is its place in the new piece and Offset where it reads from,
// both in bars at tempoBpm; Offset is measured from the source's first
// downbeat. A source shorter than a block loops (Block.Loop).

import (
	"fmt"
	"math"
	"path/filepath"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
)

// PathFile is a performance as a path through its sounds.
type PathFile struct {
	Kind     string           `json:"kind"`
	Version  int              `json:"version"`
	Name     string           `json:"name"`
	TempoBPM float64          `json:"tempoBpm"`
	Sources  []arrange.Source `json:"sources"`
	Blocks   []arrange.Block  `json:"blocks"`
	// Left is what was played that a path can't hold.
	Left []string `json:"left"`
}

// path walks a version's events and writes down what each channel played.
func performancePath(plan arrange.SoundPlan, name string, lengthMs float64) PathFile {
	bpm := plan.TempoBPM
	if bpm <= 0 {
		bpm = 120
	}
	barSec := 240 / bpm
	out := PathFile{Kind: "toolbox.jam.path", Version: 1, Name: name, TempoBPM: bpm, Sources: []arrange.Source{}, Blocks: []arrange.Block{}}
	paths := map[string]string{}
	for _, b := range plan.Buffers {
		paths[b.ID] = b.Path
	}
	type channel struct {
		lane    arrange.SoundLane
		source  arrange.Source
		on      bool
		bar     float64 // where the running block began
		offset  float64
		muted   bool
		soloed  bool
		current int // index into out.Blocks, -1 = none
		side    string
		shift   float64
		out     bool    // not joined yet, or taken off
		auto    float64 // the blend's own dB
		semis   float64 // how far it is tuned from its recording
	}
	var chans []*channel
	for _, l := range plan.Lanes {
		if len(l.Clips) == 0 {
			continue
		}
		c := l.Clips[0]
		rate := c.Rate
		if rate <= 0 {
			rate = 1
		}
		src := arrange.Source{ID: l.ID, Path: paths[c.Buffer], Name: l.Name, Role: arrange.RoleMusic, Lane: l.ID}
		if c.LoopSec > 0 {
			src.Bars = math.Round(c.LoopSec/rate/barSec*1000) / 1000
		}
		src.Grid = arrange.Grid{BPM: bpm / rate, FirstMs: c.InSec * 1000, Steady: true}
		out.Sources = append(out.Sources, src)
		chans = append(chans, &channel{lane: l, source: src, current: -1, side: l.Side})
	}
	tr := newTransport()
	strips := map[string]map[string]bool{"mute": {}, "solo": {}}
	// levels: each strip's fader in dB, and the crossfader
	level, xfade := map[string]float64{}, 0.0
	for _, c := range chans {
		level[c.lane.ID] = c.lane.GainDB
	}
	levelOf := func(c *channel) float64 {
		db := level[c.lane.ID] + level["master"] + level[c.side] + c.auto
		cross := 1.0
		if c.side == "a" && xfade > 0 || c.side == "b" && xfade < 0 {
			cross = math.Cos(math.Abs(xfade) * math.Pi / 2)
		}
		if cross < 1e-3 {
			return -60
		}
		return math.Round(math.Max(-60, math.Min(12, db+20*math.Log10(cross)))*10) / 10
	}
	soundAt := func() {
		anySolo := false
		for _, on := range strips["solo"] {
			anySolo = anySolo || on
		}
		for _, c := range chans {
			c.on = tr.playing && !c.out && levelOf(c) > -48 && !strips["mute"][c.lane.ID] && !strips["mute"][c.side] && !strips["mute"]["master"] &&
				(!anySolo || strips["solo"][c.lane.ID] || strips["solo"][c.side])
		}
	}
	posOf := func(c *channel) float64 { return tr.deck(c.side).pos + c.shift }
	// The new piece's clock runs with the song, not with the tempo fader.
	at, clock := 0.0, 0.0
	stepTo := func(sec float64) {
		for sec-clock > 1e-9 {
			n := math.Min(sec-clock, 0.01)
			rate := 0.0
			if tr.playing {
				rate = tr.master
			}
			before := map[string]float64{}
			for id, d := range tr.decks {
				before[id] = d.pos
			}
			tr.advance(n)
			at += n * rate / barSec
			clock += n
			// A loop wrapping is a jump back.
			for _, c := range chans {
				if was, ok := before[c.side]; ok && tr.deck(c.side).pos < was-1e-6 {
					c.current = -1
				}
			}
		}
	}
	n := 0
	open := func() {
		for _, c := range chans {
			if !c.on {
				c.current = -1
				continue
			}
			if c.current >= 0 {
				continue
			}
			offset := posOf(c) / barSec
			b := arrange.Block{ID: fmt.Sprintf("jam%d", n+1), Source: c.source.ID, Bar: at, Offset: offset, Shift: c.semis, Moves: []arrange.Move{}, Effects: []arrange.EffectUse{}}
			if c.source.Bars > 0 {
				b.Offset, b.Loop = math.Mod(offset, c.source.Bars), true
			}
			n++
			c.current = len(out.Blocks)
			out.Blocks = append(out.Blocks, b)
		}
	}
	grow := func() {
		for _, c := range chans {
			if c.current >= 0 {
				out.Blocks[c.current].Bars = at - out.Blocks[c.current].Bar
			}
		}
	}
	// ride writes a moved level into the running blocks: it holds, then steps.
	ride := func() {
		for _, c := range chans {
			if c.current < 0 {
				continue
			}
			b := &out.Blocks[c.current]
			db, x := levelOf(c), snap16(at-b.Bar)
			if len(b.Gain) == 0 {
				if x <= 0 || b.GainDB == db {
					b.GainDB = db
					continue
				}
				b.Gain = []arrange.CurvePoint{{At: 0, V: 0}}
			}
			last := b.Gain[len(b.Gain)-1]
			v := math.Round((db-b.GainDB)*10) / 10
			switch {
			case math.Abs(v-last.V) < 0.5:
			case x <= last.At:
				b.Gain[len(b.Gain)-1].V = v
			default:
				if x-1.0/16 > last.At {
					b.Gain = append(b.Gain, arrange.CurvePoint{At: x - 1.0/16, V: last.V})
				}
				b.Gain = append(b.Gain, arrange.CurvePoint{At: x, V: v})
			}
		}
	}
	left := map[string]bool{}
	apply := func(e arrange.SoundEvent) {
		switch e.Control {
		case "mute", "solo":
			strips[e.Control][e.Target] = e.Value >= 0.5
		case "jump":
			for _, c := range chans {
				if e.Target == "master" || e.Target == c.side {
					c.current = -1
				}
			}
		case "to", "shift", "in", "auto.db", "semis":
			for _, c := range chans {
				if e.Target != c.lane.ID {
					continue
				}
				switch e.Control {
				case "to":
					c.side, c.current = deckID(e.Value), -1
				case "shift":
					c.shift, c.current = e.Value, -1
				case "semis":
					if c.semis != e.Value {
						c.semis, c.current = e.Value, -1
					}
				case "in":
					c.out = e.Value < 0.5
				case "auto.db":
					c.auto = e.Value
				}
			}
		}
		switch e.Control {
		case "gain":
			level[e.Target] = e.Value
		case "xfade":
			xfade = e.Value
		case "mute", "solo", "jump", "loop", "tempo", "play", "pan", "to", "shift", "in", "auto.db", "auto.low", "fit", "semis":
		default:
			// only what was touched while it played
			if e.Sec > 0 {
				left[leftWord(e.Control)] = true
			}
		}
		tr.apply(e.Target, e.Control, e.Value)
	}
	i := 0
	for ; i < len(plan.Events) && plan.Events[i].Sec <= 0; i++ {
		apply(plan.Events[i])
	}
	soundAt()
	open()
	ride()
	end := lengthMs / 1000
	for t := 0.0; t < end; {
		next := end
		if i < len(plan.Events) && plan.Events[i].Sec < end {
			next = plan.Events[i].Sec
		}
		for t < next {
			t = math.Min(next, t+0.01)
			stepTo(t)
			grow()
			open() // after a loop wrap
			ride()
		}
		for ; i < len(plan.Events) && plan.Events[i].Sec <= t; i++ {
			apply(plan.Events[i])
		}
		soundAt()
		for _, c := range chans {
			if !c.on {
				c.current = -1
			}
		}
		open()
		ride()
		if next >= end {
			break
		}
	}
	// Slivers shorter than a sixteenth say nothing.
	kept := out.Blocks[:0]
	for _, b := range out.Blocks {
		if b.Bars >= 1.0/16 {
			b.Bar, b.Bars, b.Offset = snap16(b.Bar), math.Max(1.0/16, snap16(b.Bars)), snap16(b.Offset)
			kept = append(kept, b)
		}
	}
	out.Blocks = kept
	out.Left = []string{}
	for _, w := range []string{"EQ", "filters", "effects", "Deep End", "bends"} {
		if left[w] {
			out.Left = append(out.Left, w)
		}
	}
	return out
}

// leftWord names a control a path can't carry.
func leftWord(control string) string {
	c := strings.ToLower(control)
	switch {
	case strings.Contains(c, "eq"):
		return "EQ"
	case strings.Contains(c, "filter"):
		return "filters"
	case strings.Contains(c, "bend"):
		return "bends"
	case strings.Contains(c, "geode") || strings.Contains(c, "deep") || strings.Contains(c, "density") || strings.Contains(c, "trade"):
		return "Deep End"
	}
	return "effects"
}

func snap16(v float64) float64 { return math.Round(v*16) / 16 }

// SendToHorizon writes a version's path beside its take; the window hands it
// straight to Horizon (nil = the performance as it was played).
func (s *Service) SendToHorizon(id string, v *Version) (File, error) {
	r, f, err := s.m.rendering(id, v)
	if err != nil {
		return File{}, err
	}
	p := performancePath(r.Plan, f.Session.Name, r.LengthMs)
	if len(p.Blocks) == 0 {
		return File{}, core.Errorf(core.CodeValidation, "Nothing played long enough to send")
	}
	for i := range p.Sources {
		if p.Sources[i].Name == "" {
			p.Sources[i].Name = strings.TrimSuffix(filepath.Base(p.Sources[i].Path), filepath.Ext(p.Sources[i].Path))
		}
	}
	_, dir, err := s.m.load(id)
	if err != nil {
		return File{}, err
	}
	dest := filepath.Join(dir, "horizon.path.json")
	if err := writeJSON(dest, p); err != nil {
		return File{}, internal(err, "Couldn't send it to Horizon")
	}
	return File{Path: dest}, nil
}
