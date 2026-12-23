package jam

import (
	"context"
	"math"
	"path/filepath"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
	"toolbox/modules/arrangework"
)

// Ready-made sets of moves, so "Replay a performance" has something to play
// before you have played anything yourself. They are written on bars and on
// the job each sound does, so they land the same way on any song.

var houseNames = []string{"strip-back", "filter-ride", "call-and-answer"}

var houseLabels = map[string]string{"strip-back": "Strip it back", "filter-ride": "Ride the filter", "call-and-answer": "Call and answer"}

// part is what a channel is to the house moves.
type part int

const (
	pDrums part = iota
	pBass
	pVoice
	pRest
)

func partOf(path string) part {
	switch tracks.GuessRole(path) {
	case arrange.RoleDrums:
		return pDrums
	case arrange.RoleBass:
		return pBass
	case arrange.RoleLeadVocal, arrange.RoleBackingVocal, arrange.RoleLead:
		return pVoice
	}
	return pRest
}

// houseEvents are a set's control changes over `bars` bars of barSec seconds.
func houseEvents(set string, lanes []part, bars int, barSec float64) []arrange.SoundEvent {
	var out []arrange.SoundEvent
	at := func(bar float64, lane int, control string, v, glide float64) {
		if bar < float64(bars) {
			out = append(out, arrange.SoundEvent{Sec: bar * barSec, Target: laneID(lane), Control: control, Value: v, Glide: glide})
		}
	}
	mute := func(bar float64, lane int, on bool) {
		v := 0.0
		if on {
			v = 1
		}
		at(bar, lane, "mute", v, 0.008)
	}
	phrase := float64(max(4, bars/4))
	for i, p := range lanes {
		switch set {
		case "strip-back":
			// Everything, then down to the floor, then built up again one part a phrase.
			if p == pVoice || p == pRest {
				mute(phrase, i, true)
			}
			if p == pBass {
				mute(phrase*1.5, i, true)
				mute(phrase*2, i, false)
			}
			if p == pRest {
				mute(phrase*2.5, i, false)
			}
			if p == pVoice {
				mute(phrase*3, i, false)
			}
			if p == pDrums {
				mute(phrase*3-0.5, i, true)
				mute(phrase*3, i, false)
			}
			mute(float64(bars)-2, i, p != pVoice && p != pRest)
		case "filter-ride":
			if p == pDrums {
				for b := phrase; b < float64(bars); b += phrase {
					mute(b-0.5, i, true)
					mute(b, i, false)
				}
				continue
			}
			for b := 0.0; b < float64(bars); b += phrase {
				at(b, i, "flt.amount", -0.75, 0.05)
				at(b+0.02, i, "flt.amount", 0, (phrase/2)*barSec)
				at(b+phrase-2, i, "flt.amount", 0.7, 2*barSec)
				at(b+phrase-0.02, i, "flt.amount", 0, 0.01)
			}
			at(float64(bars)-4, i, "flt.amount", -0.9, 4*barSec)
		case "call-and-answer":
			if p == pDrums || p == pBass {
				continue
			}
			mine := p == pVoice
			for b := 0.0; b < float64(bars); b += 2 {
				call := int(b/2)%2 == 0
				mute(b, i, call != mine)
				if call == mine {
					at(b+1.75, i, "ech.mix", 0.55, 0.01)
					at(b+2.75, i, "ech.mix", 0, 0.2)
				}
			}
		}
	}
	slices.SortStableFunc(out, func(a, b arrange.SoundEvent) int {
		switch {
		case a.Sec < b.Sec:
			return -1
		case a.Sec > b.Sec:
			return 1
		}
		return 0
	})
	return out
}

func laneID(i int) string { return "c" + string(rune('a'+i%26)) }

// matched puts the files in the order of the channels that do the same job.
func matched(plan arrange.SoundPlan, inputs []string) []string {
	left := slices.Clone(inputs)
	var out []string
	for _, l := range plan.Lanes {
		if len(l.Clips) == 0 {
			continue
		}
		want := partOf(l.Name + ".wav")
		i := slices.IndexFunc(left, func(p string) bool { return partOf(p) == want })
		if i < 0 {
			i = 0
		}
		if len(left) == 0 {
			break
		}
		out = append(out, left[i])
		left = slices.Delete(left, i, i+1)
	}
	return append(out, left...)
}

// prepared listens to the files and returns what was heard, in order.
func (m *Module) prepared(ctx context.Context, job *core.JobContext, paths []string) ([]*arrange.Track, error) {
	if m.cfg.Work == nil {
		return nil, core.Errorf(core.CodeInternal, "Listening isn't available")
	}
	d := arrangework.PrepareData{Group: len(paths) > 1}
	for _, p := range paths {
		d.Files = append(d.Files, arrangework.PrepareFile{Path: p, Role: tracks.GuessRole(p)})
	}
	if err := m.cfg.Work.EnsurePrepared(ctx, job, d); err != nil {
		return nil, err
	}
	out := make([]*arrange.Track, len(paths))
	for i, p := range paths {
		t, err := m.cfg.Work.Tracks().Track(p)
		if err != nil || t == nil {
			return nil, core.Errorf(core.CodeNotFound, "Couldn't listen to %s", filepath.Base(p))
		}
		out[i] = t
	}
	return out, nil
}

func stemName(p string) string {
	return strings.TrimSuffix(filepath.Base(p), filepath.Ext(p))
}

// runHouse plays a ready-made set of moves on the files.
func (m *Module) runHouse(ctx context.Context, job *core.JobContext, o Options) error {
	if !slices.Contains(houseNames, o.Moves) {
		return core.ValidationError("Pick a set of moves", nil)
	}
	if len(job.Inputs) == 0 {
		return core.ValidationError("There are no sounds to play on", nil)
	}
	if len(job.Inputs) > MaxChannels {
		return core.ValidationError("Jam has eight channels: give it at most eight files", nil)
	}
	job.SetTitle("Playing " + houseLabels[o.Moves])
	heard, err := m.prepared(ctx, job.Scoped(0, 0.2), job.Inputs)
	if err != nil {
		return err
	}
	bpm, longest := 0.0, 0.0
	for i, t := range heard {
		if t.Grid.BPM > 0 && (bpm == 0 || partOf(job.Inputs[i]) == pDrums) {
			bpm = t.Grid.BPM
		}
		longest = math.Max(longest, t.DurationMs/1000)
	}
	if bpm == 0 {
		bpm = 120
	}
	barSec := 240 / bpm
	// A whole song plays through; loops go round for half a minute or more.
	bars := int(math.Round(longest / barSec))
	if bars < 16 {
		bars = 32
	}
	bars = min(bars, 160)
	seconds := float64(bars) * barSec
	plan := arrange.SoundPlan{
		Version: arrange.SoundPlanVersion, SampleRate: 44100, Seconds: seconds, TempoBPM: bpm,
		Buffers: []arrange.SoundBuffer{}, Lanes: []arrange.SoundLane{}, Master: []arrange.SoundInsert{},
		Chords: []arrange.SoundChord{}, Seed: 1, Stems: o.Stems, Mix: true,
	}
	var parts []part
	for i, p := range job.Inputs {
		parts = append(parts, partOf(p))
		buf := "b" + laneID(i)
		plan.Buffers = append(plan.Buffers, arrange.SoundBuffer{ID: buf, Path: p})
		length := heard[i].DurationMs / 1000
		plan.Lanes = append(plan.Lanes, arrange.SoundLane{
			ID: laneID(i), Name: stemName(p), GainDB: -3, Duck: []arrange.SoundDuck{},
			Inserts: []arrange.SoundInsert{
				{ID: "flt", Device: "filter", Params: map[string]float64{"amount": 0}, Curves: map[string][]arrange.SoundPoint{}, Aux: []string{}},
				{ID: "ech", Device: "echo", Params: map[string]float64{"mix": 0, "feedback": 0.45}, Curves: map[string][]arrange.SoundPoint{}, Aux: []string{}},
			},
			Clips: []arrange.SoundClip{{ID: "k" + laneID(i), Buffer: buf, Sec: seconds, LoopSec: length, Rate: 1, Env: []arrange.SoundPoint{}}},
		})
	}
	plan.Events = houseEvents(o.Moves, parts, bars, barSec)
	res, err := m.cfg.Host.RenderSound(ctx, job.Scoped(0.2, 0.85), plan)
	if err != nil {
		return err
	}
	name := cleanName(o.Name)
	if name == "" || name == "{name}" {
		name = cleanName(stemName(job.Inputs[0]) + " " + houseLabels[o.Moves])
	}
	return m.writeTake(job, o, name, plan, res, seconds*1000, []TempoPoint{{BPM: bpm}})
}
