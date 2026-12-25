package arrange

import (
	"context"

	"toolbox/core"
)

// The sound plan: how anything becomes audio.
//
// There is ONE mixer, frontend/src/blocks/live-audio (BoardCore): the same code
// plays live in an AudioWorklet and renders offline in a worker, so what you
// hear is what you export. Go turns a Score into a SoundPlan (core/arrange/render)
// and hands it to an AudioHost, which the app's window answers (core/viz broker).

// SoundPlan is a complete, deterministic description of a render. It is the
// JSON twin of frontend/src/blocks/live-audio/types.ts SoundPlan: change both.
type SoundPlan struct {
	Version    int           `json:"version"` // SoundPlanVersion
	SampleRate int           `json:"sampleRate"`
	Seconds    float64       `json:"seconds"` // without tails; tails are never cut
	TempoBPM   float64       `json:"tempoBpm"`
	Buffers    []SoundBuffer `json:"buffers"`
	Lanes      []SoundLane   `json:"lanes"`
	Master     []SoundInsert `json:"master"` // mastered mix only, never the stems
	Events     []SoundEvent  `json:"events"` // control changes, by time
	Seed       int64         `json:"seed"`
	// Stems asks for one file per lane; Mix for the exact sum of the lanes.
	Stems bool `json:"stems"`
	Mix   bool `json:"mix"`
	// Dry leaves out inserts, moves that colour, sends and ducking.
	Dry bool `json:"dry"`
	// Chords is a chord per bar for effects that follow the harmony:
	// [{"bar":0,"notes":[50,57,60,64]}] (MIDI). "" = none.
	Chords []SoundChord `json:"chords"`
	// Tempos are the tempo from each moment on, when it changes along the piece.
	Tempos []SoundTempo `json:"tempos,omitempty"`
	// Sides are chains on whole sides (every lane whose Side is the ID).
	Sides []SoundSide `json:"sides,omitempty"`
}

// SoundSide is one deck: its lanes' bus runs through Inserts, after the side's
// fader and the crossfader. Stems are taken before it; the mix includes it.
type SoundSide struct {
	ID      string        `json:"id"`
	Inserts []SoundInsert `json:"inserts"`
}

// SoundPlanVersion is the plan format.
const SoundPlanVersion = 1

// SoundChord is the harmony from Sec on.
type SoundChord struct {
	Sec   float64 `json:"sec"`
	Notes []int   `json:"notes"`
}

// SoundBuffer is an audio file the plan reads (WAV/FLAC/MP3/OGG…).
type SoundBuffer struct {
	ID   string `json:"id"`
	Path string `json:"path"` // a path in Go; a /media URL in the window
	// File is the path, in the window's copy of a plan (where Path is a URL).
	File string `json:"file,omitempty"`
}

// SoundLane is one stem: clips through a strip.
type SoundLane struct {
	ID      string        `json:"id"`
	Name    string        `json:"name"`
	Side    string        `json:"side"` // a deck with its own transport and strip; "" = the master's. "a" and "b" share the crossfader
	GainDB  float64       `json:"gainDb"`
	Pan     float64       `json:"pan"` // -1..1
	Clips   []SoundClip   `json:"clips"`
	Inserts []SoundInsert `json:"inserts"`
	// Duck dips this lane while another lane sounds.
	Duck []SoundDuck `json:"duck"`
	// Swing > 0: every off slice of the bar comes this many seconds late, the
	// beats stay. SwingSlice is a slice's length in seconds.
	Swing      float64 `json:"swing"`
	SwingSlice float64 `json:"swingSlice"`
	// SwingFrom is where the slices are counted from (0 = the start).
	SwingFrom float64 `json:"swingFrom,omitempty"`
	// Grooves say it again from each moment the tempo changes; then the three
	// above are only the first.
	Grooves []SoundGroove `json:"grooves,omitempty"`
}

// SoundGroove is a lane's swing from Sec on.
type SoundGroove struct {
	Sec   float64 `json:"sec"`
	Swing float64 `json:"swing"`
	Slice float64 `json:"slice"`
}

// SoundTempo is the tempo from Sec on.
type SoundTempo struct {
	Sec float64 `json:"sec"`
	BPM float64 `json:"bpm"`
}

// SoundDuck: when lane Key is loud, dip DB between LoHz and HiHz (0,0 = everything).
type SoundDuck struct {
	Key  string  `json:"key"`
	DB   float64 `json:"db"`
	LoHz float64 `json:"loHz"`
	HiHz float64 `json:"hiHz"`
}

// SoundClip plays part of a buffer. Overlapping clips on a lane add up.
type SoundClip struct {
	ID     string  `json:"id"`
	Buffer string  `json:"buffer"`
	AtSec  float64 `json:"atSec"` // on the timeline
	Sec    float64 `json:"sec"`   // length on the timeline
	InSec  float64 `json:"inSec"` // where reading starts
	// LoopSec > 0 repeats [InSec, InSec+LoopSec).
	LoopSec float64 `json:"loopSec"`
	Rate    float64 `json:"rate"` // varispeed; 1 = as is
	Reverse bool    `json:"reverse"`
	// Env is linear gain over the clip (sec from its start); empty = 1.
	Env []SoundPoint `json:"env"`
	// Fades are equal-power, seconds.
	FadeIn  float64 `json:"fadeIn"`
	FadeOut float64 `json:"fadeOut"`
}

// SoundPoint is a value at a time.
type SoundPoint struct {
	Sec float64 `json:"sec"`
	V   float64 `json:"v"`
}

// SoundInsert is a DSP device from frontend/src/blocks/dsp/<device>/dsp.ts.
type SoundInsert struct {
	ID     string `json:"id"`
	Device string `json:"device"` // "eq3", "filter", "geode", "limiter", …
	// Off bypasses it (de-clicked).
	Off bool `json:"off"`
	// Params are real values by parameter ID (missing = default); Curves are
	// real values over timeline seconds.
	Params map[string]float64      `json:"params"`
	Curves map[string][]SoundPoint `json:"curves"`
	// FromSec/ToSec limit it to a stretch (0,0 = always); it crossfades in and out over 5 ms and lets its tail ring.
	// Aux are lane IDs the device also hears (Skin Swap's skin, Trade's other side).
	Aux     []string `json:"aux"`
	FromSec float64  `json:"fromSec"`
	ToSec   float64  `json:"toSec"`
	Seed    int64    `json:"seed"`
}

// SoundEvent is a control change at an exact time (Jam's raw log).
type SoundEvent struct {
	Sec    float64 `json:"sec"`
	Target string  `json:"target"` // lane ID, "a", "b", "master"
	// Control is "<insertId>.<param>", "<insertId>!<trigger>", "<insertId>.off",
	// "gain" (dB), "pan", "mute" (0/1), "solo" (0/1), "xfade" (-1..1), "tempo"
	// (ratio of the plan's tempo, varispeed), or transport: "jump" (seconds),
	// "loop" (length in seconds, 0 = off), all on master or a side.
	Control string  `json:"control"`
	Value   float64 `json:"value"`
	Glide   float64 `json:"glide"` // seconds; 0.010 = the default de-click
}

// SoundResult is what a render returns.
type SoundResult struct {
	Mix     string            `json:"mix"`   // WAV 32-bit float ("" if not asked)
	Stems   map[string]string `json:"stems"` // lane ID → WAV 32-bit float
	Seconds float64           `json:"seconds"`
	PeakDB  float64           `json:"peakDb"`
}

// AudioHost renders a plan. The app's implementation sends it to the window
// (core/viz RenderBroker.RenderSound); tests use a fake. It returns
// viz.ErrNoHost's error (a pipeline "waiting") while no window is open.
type AudioHost interface {
	RenderSound(ctx context.Context, job *core.JobContext, plan SoundPlan) (SoundResult, error)
	// HostError is nil when a window can render now.
	HostError() error
}

// Scorer turns a document into a Score.
type Scorer interface {
	Score() (Score, error)
}

// BarAt is the bar (from 0) playing at a moment, through every change of tempo.
func (p SoundPlan) BarAt(sec float64) float64 {
	bar, from, bpm := 0.0, 0.0, p.TempoBPM
	for i, t := range p.Tempos {
		if i > 0 && t.Sec > sec+1e-9 {
			break
		}
		bar += (t.Sec - from) * bpm / 240
		from, bpm = t.Sec, t.BPM
	}
	return bar + (sec-from)*bpm/240
}

// SecAt is when a bar plays, through every change of tempo.
func (p SoundPlan) SecAt(bar float64) float64 {
	at, from, bpm := 0.0, 0.0, p.TempoBPM
	for _, t := range p.Tempos {
		next := at + (t.Sec-from)*bpm/240
		if next > bar+1e-9 {
			break
		}
		at, from, bpm = next, t.Sec, t.BPM
	}
	return from + (bar-at)*240/bpm
}
