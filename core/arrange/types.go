// Package arrange is the engine Horizon, Overprint, Jam and Cabinet share
// (Phase 29, SPEC.md "Engine"). Everything here works on symbols: bars, notes
// and chords. Positions and lengths are in BARS of 4/4, never milliseconds, so
// a tempo change can't knock anything off the grid.
//
// The types in this file are frozen (docs/specs/phase-29-build.md). Sub-packages:
// analysis (the engine's arrange.* results), bloom (stage files), warp (Rubber
// Band cache), render (blocks → sound), export, plan, ghost, als, taste, ask.
// They never import a module.
package arrange

// Role is the job a sound does in a song.
type Role string

const (
	RoleLeadVocal    Role = "lead-vocal"
	RoleBackingVocal Role = "backing-vocal"
	RoleDrums        Role = "drums"
	RoleBass         Role = "bass"
	RoleMusic        Role = "music"
	RoleInstrumental Role = "instrumental"
	RoleFullMix      Role = "full-mix"
	RoleLead         Role = "lead"    // a melody that isn't a voice
	RoleTexture      Role = "texture" // pads, noise, room
	RoleFX           Role = "fx"      // risers, impacts, one-offs
	RoleOneShot      Role = "one-shot"
)

// Roles in display order.
var Roles = []Role{RoleLeadVocal, RoleBackingVocal, RoleDrums, RoleBass, RoleMusic, RoleLead, RoleTexture, RoleFX, RoleOneShot, RoleInstrumental, RoleFullMix}

// Stage is one stage of a part's life (SPEC "Bloom").
type Stage string

const (
	StageSeed       Stage = "seed"         // dial 0
	StageSprout     Stage = "sprout"       // dial 1
	StageBud        Stage = "bud"          // dial 2
	StageBloom      Stage = "bloom"        // dial 3: exactly as it was made
	StageOvergrown  Stage = "overgrown"    // dial 4
	StageGoneToSeed Stage = "gone-to-seed" // off the dial
	StagePressed    Stage = "pressed"      // off the dial
	StageRoots      Stage = "roots"        // off the dial
)

// DialStages are the stages of the continuous dial, by dial value 0..4.
var DialStages = []Stage{StageSeed, StageSprout, StageBud, StageBloom, StageOvergrown}

// Stages is every stage.
var Stages = append(append([]Stage{}, DialStages...), StageGoneToSeed, StagePressed, StageRoots)

// DialBloom is the dial value that means "exactly as it was made".
const DialBloom = 3.0

// Point is one point of a horizon stroke.
type Point struct {
	Bar     float64 `json:"bar"`
	Height  float64 `json:"height"`  // 0..1 intensity
	Density float64 `json:"density"` // 0..1
}

// CurvePoint is one point of a value drawn across a block: linear between
// points, held before the first and after the last. At is in bars from the
// block's start.
type CurvePoint struct {
	At float64 `json:"at"`
	V  float64 `json:"v"`
}

// Block is one placed stretch of a sound: the unit every tool arranges.
type Block struct {
	ID     string `json:"id"`
	Source string `json:"source"` // a Source's ID
	// Bar is where it starts (bar 0 = the song's first bar); Bars its length.
	Bar  float64 `json:"bar"`
	Bars float64 `json:"bars"`
	// Offset is where reading starts in the source, in source bars.
	Offset float64 `json:"offset"`
	// Loop repeats [Offset, source end) or, when LoopBars > 0, [Offset, Offset+LoopBars).
	Loop     bool    `json:"loop"`
	LoopBars float64 `json:"loopBars"`
	GainDB   float64 `json:"gainDb"`
	// Gain is extra dB over the block (empty = 0).
	Gain []CurvePoint `json:"gain"`
	// Bloom is the dial (0..4) over the block; empty = DialBloom. Stage, when
	// set, is an off-dial stage used for the whole block instead.
	Bloom []CurvePoint `json:"bloom"`
	Stage Stage        `json:"stage"`
	// Speed is 0.5, 1 or 2 (gait changes); 0 = 1.
	Speed   float64 `json:"speed"`
	Reverse bool    `json:"reverse"`
	// Shift is semitones on top of the source's own shift.
	Shift float64 `json:"shift"`
	// Fades are in bars; 0 = the 5..20 ms equal-power edit crossfade.
	FadeIn  float64     `json:"fadeIn"`
	FadeOut float64     `json:"fadeOut"`
	Moves   []Move      `json:"moves"`
	Effects []EffectUse `json:"effects"`
	// OnPurpose are the craft-floor promises switched off here ("*" = all).
	OnPurpose []Promise `json:"onPurpose"`
	Section   string    `json:"section"` // a Section's ID ("" = none)
	Lane      string    `json:"lane"`    // lane override ("" = the source's lane)
	Muted     bool      `json:"muted"`
	Seed      int64     `json:"seed"`
	// Without are the whole-piece changes (Overprint's twists) that leave this
	// block alone, by ID; "*" = all of them.
	Without []string `json:"without,omitempty"`
}

// MoveKind is a transformation inside a block (SPEC "Making versions").
type MoveKind string

const (
	MoveFilterBuild  MoveKind = "filter-build"  // low-pass or high-pass sweep: Amount 0..1, params "from","to" (0..1)
	MoveStutter      MoveKind = "stutter"       // param "div" = slices per bar
	MoveChop         MoveKind = "chop"          // re-order hits on the grid; seeded
	MoveCallResponse MoveKind = "call-response" // alternate bars silent/playing; param "phase"
	MoveEchoOut      MoveKind = "echo-out"      // the last beat echoes away
	MoveReverseTail  MoveKind = "reverse-tail"  // a reversed swell into the block's start
	MoveDropOut      MoveKind = "drop-out"      // silence for the span
	MoveTapeStop     MoveKind = "tape-stop"
	MoveGate         MoveKind = "gate"  // rhythmic gate; param "div"
	MoveWiden        MoveKind = "widen" // Amount 0..1
	MoveFog          MoveKind = "fog"   // reverb tail over what follows
	MoveSaved        MoveKind = "saved" // a move saved from Jam: Ref is its ID
)

// Move is one transformation over [At, At+Bars) of its block.
type Move struct {
	ID     string             `json:"id"`
	Kind   MoveKind           `json:"kind"`
	At     float64            `json:"at"` // bars from the block's start
	Bars   float64            `json:"bars"`
	Amount float64            `json:"amount"` // 0..1
	Params map[string]float64 `json:"params"`
	Ref    string             `json:"ref"` // MoveSaved: the saved move's ID
	Seed   int64              `json:"seed"`
}

// EffectUse lays a Cabinet effect over a stretch of a block or a chain.
type EffectUse struct {
	ID     string  `json:"id"`
	Effect string  `json:"effect"` // "geode", "black-hole", …
	Preset string  `json:"preset"`
	At     float64 `json:"at"`   // bars from the block's start
	Bars   float64 `json:"bars"` // 0 = to the end
	// Curves draw a knob (0..1 of its range) across the span; Params hold it still.
	Params map[string]float64      `json:"params"`
	Curves map[string][]CurvePoint `json:"curves"`
	Seed   int64                   `json:"seed"`
}

// Source is a sound the renderer can place: a Horizon part, an Overprint
// track or loose sound, a Jam channel.
type Source struct {
	ID    string  `json:"id"`
	Path  string  `json:"path"`
	Name  string  `json:"name"`
	Group string  `json:"group"` // the song it belongs to ("" = the piece itself)
	Role  Role    `json:"role"`
	Lane  string  `json:"lane"` // stem lane in exports: "lead-vocal", "drums", …
	Bars  float64 `json:"bars"` // length in bars at its own tempo; 0 = one-shot
	Grid  Grid    `json:"grid"` // its own beat grid (one-shots: zero)
	Key   string  `json:"key"`  // "D minor", "" = unpitched or unknown
	Shift float64 `json:"shift"`
	// Voice says what a shift does to the sound's formants (its body, what makes
	// a voice small or big): "keep" them where they were, "follow" the pitch, or
	// "" for the usual: voices keep, everything else follows.
	Voice string `json:"voice"`
	// Tone moves the formants by themselves, in semitones on top of that.
	Tone float64 `json:"tone"`
	// LeaveAs allows only fades and level.
	LeaveAs bool `json:"leaveAs"`
	// Swing makes every other eighth or sixteenth late: 0..1 (1 = triplet
	// feel). SwingGrid is 8 or 16.
	Swing     float64 `json:"swing"`
	SwingGrid int     `json:"swingGrid"`
	// Friends are source IDs that already work together (exempt from clash).
	Friends []string `json:"friends"`
}

// Grid is a file's beat grid (SPEC "A finer beat grid").
type Grid struct {
	BPM float64 `json:"bpm"`
	// FirstMs is the first downbeat, in ms from the start of the file.
	FirstMs float64 `json:"firstMs"`
	// Steady grids are BPM + FirstMs. Otherwise BarsMs has every downbeat.
	Steady bool      `json:"steady"`
	BarsMs []float64 `json:"barsMs"`
	// Confirmed: a person said so, or the tempo was given (an Ableton set, a
	// loop whose length is a whole number of bars).
	Confirmed  bool    `json:"confirmed"`
	Confidence float64 `json:"confidence"` // 0..1
	MedianErr  float64 `json:"medianErrMs"`
	Problem    string  `json:"problem"` // "", "not-4-4", "drifts", "no-beat"
}

// Section names a stretch of the song for display, session sheets and forks.
type Section struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Bar   float64 `json:"bar"`
	Bars  float64 `json:"bars"`
	Color string  `json:"color"`
}

// Promise is one line of the craft floor (SPEC "The craft floor").
type Promise string

const (
	PromiseTime    Promise = "time"    // layers hit together
	PromiseWords   Promise = "words"   // vocal cuts fall in gaps
	PromiseLowEnd  Promise = "low-end" // one bass, one main kick
	PromiseClash   Promise = "clash"   // notes don't fight by accident
	PromiseStretch Promise = "stretch" // stretching sounds natural
	PromiseClean   Promise = "clean"   // peaks, clicks, accidental silence
	PromiseLoud    Promise = "loud"    // as loud as its neighbours
	PromiseAll     Promise = "*"
)

// Break is one broken promise, in words a person can use.
type Break struct {
	Promise Promise  `json:"promise"`
	Bar     float64  `json:"bar"`
	Blocks  []string `json:"blocks"`
	Message string   `json:"message"`
}

// Score is a piece ready to be planned, checked or rendered: what every
// document turns itself into.
type Score struct {
	TempoBPM float64   `json:"tempoBpm"`
	Bars     float64   `json:"bars"`
	Key      string    `json:"key"`
	Sources  []Source  `json:"sources"`
	Blocks   []Block   `json:"blocks"`
	Sections []Section `json:"sections"`
	// OnPurpose switches promises off for the whole piece.
	OnPurpose []Promise `json:"onPurpose"`
	// Finish is the master's character: "clean", "club", "hyperpop" ("" = clean).
	Finish string `json:"finish"`
	Seed   int64  `json:"seed"`
}

// Body is the values that draw a sound (SPEC "Every sound has a body"). Every
// array covers the whole file evenly; values are 0..1 unless said otherwise.
type Body struct {
	Version    int       `json:"version"`
	DurationMs float64   `json:"durationMs"`
	Envelope   []float32 `json:"envelope"`   // loudness (512 points)
	Brightness []float32 `json:"brightness"` // spectral centroid (128)
	Noise      []float32 `json:"noise"`      // flatness (128)
	Pitch      []float32 `json:"pitch"`      // 0 = low, 1 = high; -1 = unpitched (128)
	Low        []float32 `json:"low"`        // energy under 200 Hz (128)
	High       []float32 `json:"high"`       // energy over 4 kHz (128)
	Onsets     []float32 `json:"onsets"`     // ms
	Strengths  []float32 `json:"strengths"`  // 0..1, one per onset
	Gait       []float32 `json:"gait"`       // hit weight per 16th of a bar (16)
	Hue        float32   `json:"hue"`        // 0..1, from its mean brightness and pitch
	BestMs     float64   `json:"bestMs"`     // where its best second starts
	Loudness   float64   `json:"loudness"`   // LUFS
	Seed       uint32    `json:"seed"`       // from the file's content: its fixed irregularities
}
