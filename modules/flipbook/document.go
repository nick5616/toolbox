package flipbook

import (
	"crypto/rand"
	"fmt"
	"regexp"
	"strings"

	"toolbox/core"
)

// DocVersion is the flipbook document's schema version.
const DocVersion = 1

// Limits (SPEC §2.1, §2.2, §9).
const (
	MaxFrames     = 999
	MaxSounds     = 32
	MaxCues       = 2000
	MaxHold       = 60
	MaxSoundMs    = 60_000
	MaxMusicMs    = 600_000
	MinDim        = 64
	MaxDim        = 1920
	MaxPixels     = 2_073_600
	MaxLayerName  = 40
	MaxSoundName  = 60
	MaxViewBytes  = 16 << 10
	MinGain       = -24.0
	MaxGain       = 12.0
	SoundLanes    = 4
	DefaultFPS    = 8
	DefaultPaper  = "#f6f1e3" // Cream
	DefaultPreset = "pocket"
)

// SpeedSteps are the allowed frames per second.
var SpeedSteps = [...]int{1, 2, 3, 4, 6, 8, 12, 15, 24, 30}

// Preset is a named canvas size.
type Preset struct {
	ID     string `json:"id"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

// Presets are the canvas sizes of SPEC §2.1 ("custom" takes its own size).
var Presets = []Preset{
	{"pocket", 320, 240},
	{"classic", 640, 480},
	{"wide", 640, 360},
	{"square", 480, 480},
	{"tall", 360, 640},
	{"hd", 1280, 720},
	{"fhd", 1920, 1080},
}

// PresetSize returns a named preset's size.
func PresetSize(id string) (w, h int, ok bool) {
	for _, p := range Presets {
		if p.ID == id {
			return p.Width, p.Height, true
		}
	}
	return 0, 0, false
}

// Layer IDs, bottom to top in FlipDoc.Layers.
const (
	LayerBottom = "c"
	LayerMiddle = "b"
	LayerTop    = "a"
)

// PencilBox is the default ink set (SPEC §3.4). Slots 9-16 are tints (slots
// 9-12: 45 % toward white) and shades (slots 13-16: 35 % toward black) of
// slots 1-8, computed once and frozen here and in frontend/src/flipbook/palettes.ts.
var PencilBox = [16]string{
	"#2a2a2e", "#e5533d", "#2f5fd0", "#4c9a52", "#f2b233", "#8a4fa3", "#59b7e6", "#ffffff",
	"#8a8a8c", "#f1a094", "#8da7e5", "#9dc7a0", "#9d7421", "#5a336a", "#3a7796", "#a6a6a6",
}

// FlipDoc is a flipbook project's document (stored as JSON in projects).
type FlipDoc struct {
	Version int          `json:"version"` // DocVersion
	Width   int          `json:"width"`
	Height  int          `json:"height"`
	FPS     int          `json:"fps"` // one of SpeedSteps
	Loop    bool         `json:"loop"`
	Paper   string       `json:"paper"`  // "#rrggbb"
	Inks    [16]string   `json:"inks"`   // "#rrggbb"; ink index i+1 in .ink files (0 = clear)
	Shown   int          `json:"shown"`  // 8 or 16 visible slots (UI only)
	Layers  [3]FlipLayer `json:"layers"` // bottom to top; IDs fixed "c","b","a"
	Frames  []FlipFrame  `json:"frames"` // 1..999
	Sounds  []FlipSound  `json:"sounds"` // the bin, at most 32
	Cues    []FlipCue    `json:"cues"`   // at most 2000
	Music   *FlipMusic   `json:"music,omitempty"`
	Cover   string       `json:"cover"` // frame ID for thumb.jpg ("" = first frame)
	View    string       `json:"view"`  // JSON (frontend schema); opaque to Go
}

// FlipLayer is one of the three ink layers' flipbook-wide settings.
type FlipLayer struct {
	ID     string `json:"id"`   // "a" | "b" | "c"
	Name   string `json:"name"` // at most 40 characters
	Hidden bool   `json:"hidden"`
	Locked bool   `json:"locked"`
}

// FlipFrame is one frame.
type FlipFrame struct {
	ID    string   `json:"id"`              // 8 chars [a-z0-9], unique in the flipbook
	Hold  int      `json:"hold"`            // 1..60 ticks
	Paper string   `json:"paper,omitempty"` // "" = doc paper, else "#rrggbb"
	Photo string   `json:"photo,omitempty"` // photo ID (photos/<id>.jpg): the frame's backdrop, exported
	Guide string   `json:"guide,omitempty"` // photo ID shown on the Desk only (tracing), never exported
	Inked []string `json:"inked"`           // layer IDs that have a .ink file for this frame
	Rev   int      `json:"rev"`             // bumps on every ink save (thumbnail/cache key)
}

// FlipSound is one entry of the flipbook's sound bin.
type FlipSound struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Kind       string `json:"kind"` // "kit" | "recorded" | "imported"
	KitID      string `json:"kitId,omitempty"`
	Source     string `json:"source,omitempty"` // imported-from path (lineage only; never modified)
	DurationMs int    `json:"durationMs"`
}

// FlipCue pins a sound to a frame on one of four lanes.
type FlipCue struct {
	ID    string  `json:"id"`
	Lane  int     `json:"lane"`  // 0..3
	Frame string  `json:"frame"` // frame ID: the cue moves with its frame
	Sound string  `json:"sound"` // sound ID
	Gain  float64 `json:"gain"`  // dB, -24..12
}

// FlipMusic is the flipbook's music track.
type FlipMusic struct {
	File       string  `json:"file"` // "music/<sanitised name>.<ext>" inside the project
	Name       string  `json:"name"`
	Source     string  `json:"source"`   // lineage only
	OffsetMs   int     `json:"offsetMs"` // 0..duration
	Gain       float64 `json:"gain"`     // dB, -24..12
	DurationMs int     `json:"durationMs"`
}

// Sound kinds.
const (
	SoundKit      = "kit"
	SoundRecorded = "recorded"
	SoundImported = "imported"
)

var (
	idRe  = regexp.MustCompile(`^[a-z0-9]{8}$`)
	hexRe = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
)

// NewID returns a fresh 8-character [a-z0-9] ID (frames, sounds, cues, photos).
func NewID() string {
	const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(fmt.Sprintf("flipbook: no randomness: %v", err))
	}
	for i := range b {
		b[i] = alphabet[int(b[i])%len(alphabet)]
	}
	return string(b[:])
}

// ValidID reports whether s is a well-formed ID.
func ValidID(s string) bool { return idRe.MatchString(s) }

// ValidHex reports whether s is "#rrggbb".
func ValidHex(s string) bool { return hexRe.MatchString(s) }

// ValidFPS reports whether fps is one of SpeedSteps.
func ValidFPS(fps int) bool {
	for _, s := range SpeedSteps {
		if s == fps {
			return true
		}
	}
	return false
}

// ValidSize applies the size rule: even W and H in 64..1920, W x H <= 2 073 600.
func ValidSize(w, h int) bool {
	return w >= MinDim && w <= MaxDim && h >= MinDim && h <= MaxDim && w%2 == 0 && h%2 == 0 && w*h <= MaxPixels
}

// NewDoc makes a one-frame flipbook of a named preset (pocket when "").
// fps 0 = 8; paper "" = Cream. Use NewDocSized for custom sizes.
func NewDoc(preset string, fps int, paper string) (FlipDoc, error) {
	if preset == "" {
		preset = DefaultPreset
	}
	w, h, ok := PresetSize(preset)
	if !ok {
		return FlipDoc{}, core.ValidationError(fmt.Sprintf("Unknown size %q", preset), map[string]string{"preset": "Unknown size"})
	}
	return NewDocSized(w, h, fps, paper)
}

// NewDocSized makes a one-frame flipbook of any valid size.
func NewDocSized(w, h, fps int, paper string) (FlipDoc, error) {
	if fps == 0 {
		fps = DefaultFPS
	}
	if paper == "" {
		paper = DefaultPaper
	}
	paper = strings.ToLower(paper)
	d := FlipDoc{
		Version: DocVersion, Width: w, Height: h, FPS: fps, Loop: true, Paper: paper,
		Inks: PencilBox, Shown: 8,
		Layers: [3]FlipLayer{
			{ID: LayerBottom, Name: "Bottom"},
			{ID: LayerMiddle, Name: "Middle"},
			{ID: LayerTop, Name: "Top"},
		},
		Frames: []FlipFrame{{ID: NewID(), Hold: 1, Inked: []string{}}},
		Sounds: []FlipSound{},
		Cues:   []FlipCue{},
	}
	if err := d.Validate(); err != nil {
		return FlipDoc{}, err
	}
	return d, nil
}

// Normalize makes nil slices empty so the wire never carries null.
func (d *FlipDoc) Normalize() {
	if d.Frames == nil {
		d.Frames = []FlipFrame{}
	}
	for i := range d.Frames {
		if d.Frames[i].Inked == nil {
			d.Frames[i].Inked = []string{}
		}
	}
	if d.Sounds == nil {
		d.Sounds = []FlipSound{}
	}
	if d.Cues == nil {
		d.Cues = []FlipCue{}
	}
}

func fieldErr(field, msg string) error {
	return core.ValidationError(msg, map[string]string{field: msg})
}

// Validate enforces every limit of SPEC §2.2 and returns a
// core.ValidationError naming the offending field (JSON path style).
func (d FlipDoc) Validate() error {
	if d.Version != DocVersion {
		return fieldErr("version", fmt.Sprintf("Unsupported flipbook version %d", d.Version))
	}
	if !ValidSize(d.Width, d.Height) {
		return fieldErr("width", fmt.Sprintf("Size %d x %d isn't allowed: use even sizes from %d to %d, up to 2 073 600 pixels", d.Width, d.Height, MinDim, MaxDim))
	}
	if !ValidFPS(d.FPS) {
		return fieldErr("fps", fmt.Sprintf("%d frames per second isn't one of the speed steps", d.FPS))
	}
	if !ValidHex(d.Paper) {
		return fieldErr("paper", "Paper must be a colour like #f6f1e3")
	}
	for i, c := range d.Inks {
		if !ValidHex(c) {
			return fieldErr(fmt.Sprintf("inks[%d]", i), "Inks must be colours like #2a2a2e")
		}
	}
	if d.Shown != 8 && d.Shown != 16 {
		return fieldErr("shown", "Shown inks must be 8 or 16")
	}
	want := [3]string{LayerBottom, LayerMiddle, LayerTop}
	for i, l := range d.Layers {
		if l.ID != want[i] {
			return fieldErr(fmt.Sprintf("layers[%d].id", i), fmt.Sprintf("Layer %d must have id %q", i, want[i]))
		}
		if len([]rune(l.Name)) > MaxLayerName {
			return fieldErr(fmt.Sprintf("layers[%d].name", i), fmt.Sprintf("Layer names are at most %d characters", MaxLayerName))
		}
	}
	if n := len(d.Frames); n < 1 || n > MaxFrames {
		return fieldErr("frames", fmt.Sprintf("A flipbook has 1 to %d frames", MaxFrames))
	}
	frames := make(map[string]bool, len(d.Frames))
	for i, f := range d.Frames {
		p := fmt.Sprintf("frames[%d]", i)
		if !ValidID(f.ID) {
			return fieldErr(p+".id", "Frame IDs are 8 letters or digits")
		}
		if frames[f.ID] {
			return fieldErr(p+".id", "Frame IDs must be unique")
		}
		frames[f.ID] = true
		if f.Hold < 1 || f.Hold > MaxHold {
			return fieldErr(p+".hold", fmt.Sprintf("A frame lasts 1 to %d ticks", MaxHold))
		}
		if f.Paper != "" && !ValidHex(f.Paper) {
			return fieldErr(p+".paper", "Paper must be a colour like #f6f1e3")
		}
		if f.Photo != "" && !ValidID(f.Photo) {
			return fieldErr(p+".photo", "Photo IDs are 8 letters or digits")
		}
		if f.Guide != "" && !ValidID(f.Guide) {
			return fieldErr(p+".guide", "Guide IDs are 8 letters or digits")
		}
		seen := map[string]bool{}
		for j, l := range f.Inked {
			if l != LayerBottom && l != LayerMiddle && l != LayerTop {
				return fieldErr(fmt.Sprintf("%s.inked[%d]", p, j), "Inked layers are a, b or c")
			}
			if seen[l] {
				return fieldErr(fmt.Sprintf("%s.inked[%d]", p, j), "A layer is listed once")
			}
			seen[l] = true
		}
		if f.Rev < 0 {
			return fieldErr(p+".rev", "Rev can't be negative")
		}
	}
	if len(d.Sounds) > MaxSounds {
		return fieldErr("sounds", fmt.Sprintf("A flipbook holds at most %d sounds", MaxSounds))
	}
	sounds := make(map[string]bool, len(d.Sounds))
	for i, s := range d.Sounds {
		p := fmt.Sprintf("sounds[%d]", i)
		if !ValidID(s.ID) {
			return fieldErr(p+".id", "Sound IDs are 8 letters or digits")
		}
		if sounds[s.ID] {
			return fieldErr(p+".id", "Sound IDs must be unique")
		}
		sounds[s.ID] = true
		if len([]rune(s.Name)) > MaxSoundName {
			return fieldErr(p+".name", fmt.Sprintf("Sound names are at most %d characters", MaxSoundName))
		}
		switch s.Kind {
		case SoundKit, SoundRecorded, SoundImported:
		default:
			return fieldErr(p+".kind", "A sound is kit, recorded or imported")
		}
		if s.DurationMs < 0 || s.DurationMs > MaxSoundMs {
			return fieldErr(p+".durationMs", "Sounds last at most 60 seconds")
		}
	}
	if len(d.Cues) > MaxCues {
		return fieldErr("cues", fmt.Sprintf("A flipbook holds at most %d cues", MaxCues))
	}
	cues := make(map[string]bool, len(d.Cues))
	for i, c := range d.Cues {
		p := fmt.Sprintf("cues[%d]", i)
		if !ValidID(c.ID) {
			return fieldErr(p+".id", "Cue IDs are 8 letters or digits")
		}
		if cues[c.ID] {
			return fieldErr(p+".id", "Cue IDs must be unique")
		}
		cues[c.ID] = true
		if c.Lane < 0 || c.Lane >= SoundLanes {
			return fieldErr(p+".lane", "A cue's lane is 0 to 3")
		}
		if !frames[c.Frame] {
			return fieldErr(p+".frame", "A cue points at a frame that doesn't exist")
		}
		if !sounds[c.Sound] {
			return fieldErr(p+".sound", "A cue points at a sound that isn't in the bin")
		}
		if c.Gain < MinGain || c.Gain > MaxGain {
			return fieldErr(p+".gain", "Gain is -24 to +12 dB")
		}
	}
	if m := d.Music; m != nil {
		if !validMusicFile(m.File) {
			return fieldErr("music.file", "The music file must be music/<name> inside the project")
		}
		if m.DurationMs < 0 || m.DurationMs > MaxMusicMs {
			return fieldErr("music.durationMs", "Music lasts at most 10 minutes")
		}
		if m.OffsetMs < 0 || m.OffsetMs > m.DurationMs {
			return fieldErr("music.offsetMs", "The music offset is within the song")
		}
		if m.Gain < MinGain || m.Gain > MaxGain {
			return fieldErr("music.gain", "Gain is -24 to +12 dB")
		}
	}
	if d.Cover != "" && !frames[d.Cover] {
		return fieldErr("cover", "The cover frame doesn't exist")
	}
	if len(d.View) > MaxViewBytes {
		return fieldErr("view", "The view settings are too large")
	}
	return nil
}

func validMusicFile(f string) bool {
	rest, ok := strings.CutPrefix(f, "music/")
	if !ok || rest == "" || strings.ContainsAny(rest, `/\:`) || strings.HasPrefix(rest, ".") || strings.Contains(rest, "..") {
		return false
	}
	return strings.Contains(rest, ".") && !strings.HasSuffix(rest, ".")
}
