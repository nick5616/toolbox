// Package als reads an Ableton Live Set (.als: gzipped XML, Live 9 to 12):
// tempo, tracks, clips, locators. It only reads. The file is streamed and held
// to strict limits, so a zip bomb or an enormous document ends in an error.
package als

import (
	"compress/gzip"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"sort"
	"strconv"
	"strings"
)

// Limits on a set. Real sets unpack to a few MB, rarely past 200.
const (
	MaxFileBytes = 64 << 20
	MaxXMLBytes  = 512 << 20
	// MaxRun is the longest stretch without a tag (plug-in states are long).
	MaxRun       = 48 << 20
	MaxDepth     = 128
	MaxTracks    = 1000
	MaxClips     = 20000
	MaxLocators  = 2000
	maxText      = 512
	maxBeats     = 4 * 20000
	maxWarpMarks = 4
)

// ErrTooBig is a set over the limits.
var ErrTooBig = errors.New("this set is too big to read")

// ErrNotSet is a file that isn't a Live Set.
var ErrNotSet = errors.New("this isn't an Ableton Live Set")

// Set is what Horizon takes from a Live Set. Times are in beats (quarter notes).
type Set struct {
	Creator string    `json:"creator"`
	Live    int       `json:"live"` // major version: 9..12
	Tempo   float64   `json:"tempo"`
	SigNum  int       `json:"sigNum"`
	Tracks  []Track   `json:"tracks"`
	Marks   []Locator `json:"locators"`
}

// Track kinds.
const (
	KindAudio  = "audio"
	KindMIDI   = "midi"
	KindGroup  = "group"
	KindReturn = "return"
)

// Track is one track, in the set's order.
type Track struct {
	ID    int    `json:"id"`
	Name  string `json:"name"`
	Kind  string `json:"kind"`
	Color int    `json:"color"` // Live's palette index, -1 = none
	Group int    `json:"group"` // the group track's ID, -1 = none
	Muted bool   `json:"muted"`
	// Clips are the arrangement, by start. Session are the clip slots.
	Clips   []Clip `json:"clips"`
	Session []Clip `json:"session"`
}

// Clip is one clip.
type Clip struct {
	Name  string  `json:"name"`
	Start float64 `json:"start"` // beats on the arrangement (session: 0)
	End   float64 `json:"end"`
	// Loop: beats when warped, seconds when not.
	LoopOn        bool    `json:"loopOn"`
	LoopStart     float64 `json:"loopStart"`
	LoopEnd       float64 `json:"loopEnd"`
	StartRelative float64 `json:"startRelative"`
	Warped        bool    `json:"warped"`
	Color         int     `json:"color"`
	Disabled      bool    `json:"disabled"`
	Slot          int     `json:"slot"` // session row, -1 = arrangement
	// File is the sample's file name ("" for MIDI).
	File string `json:"file"`
	// SampleBPM is the sample's own tempo from its first warp markers, 0 = unknown.
	SampleBPM float64 `json:"sampleBpm"`
}

// Locator is a named place on the arrangement.
type Locator struct {
	Beat float64 `json:"beat"`
	Name string  `json:"name"`
}

// End is the last beat any arrangement clip reaches.
func (s *Set) End() float64 {
	end := 0.0
	for _, t := range s.Tracks {
		for _, c := range t.Clips {
			end = math.Max(end, c.End)
		}
	}
	return end
}

// Open reads the set at path. The file is opened read-only.
func Open(path string) (*Set, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open set: %w", err)
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, fmt.Errorf("open set: %w", err)
	}
	if st.IsDir() {
		return nil, ErrNotSet
	}
	if st.Size() > MaxFileBytes {
		return nil, ErrTooBig
	}
	return Read(f)
}

// Read parses a gzipped Live Set.
func Read(r io.Reader) (*Set, error) {
	z, err := gzip.NewReader(io.LimitReader(r, MaxFileBytes+1))
	if err != nil {
		return nil, ErrNotSet
	}
	defer z.Close()
	return parse(&guard{r: z, total: MaxXMLBytes, maxRun: MaxRun})
}

// guard stops a document that unpacks too far, or has one enormous token.
type guard struct {
	r                  io.Reader
	total, run, maxRun int
}

func (g *guard) Read(p []byte) (int, error) {
	n, err := g.r.Read(p)
	g.total -= n
	if i := strings.LastIndexByte(string(p[:n]), '<'); i >= 0 {
		g.run = n - i
	} else {
		g.run += n
	}
	if g.total < 0 || g.run > g.maxRun {
		return 0, ErrTooBig
	}
	return n, err
}

type parser struct {
	set   Set
	stack []string
	clips int

	track     *Track
	trackAt   int // depth of the track element
	clip      *Clip
	clipAt    int
	locator   *Locator
	slot      int
	marks     [][2]float64 // sec, beat
	haveTempo bool
}

func parse(r io.Reader) (*Set, error) {
	d := xml.NewDecoder(r)
	d.Strict = true
	p := &parser{set: Set{Tempo: 120, SigNum: 4, Tracks: []Track{}, Marks: []Locator{}}}
	root := false
	for {
		tok, err := d.RawToken()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			if errors.Is(err, ErrTooBig) {
				return nil, ErrTooBig
			}
			return nil, fmt.Errorf("%w (%v)", ErrNotSet, err)
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if !root {
				if t.Name.Local != "Ableton" {
					return nil, ErrNotSet
				}
				root = true
				p.header(t)
			}
			if len(p.stack) >= MaxDepth {
				return nil, ErrTooBig
			}
			p.stack = append(p.stack, t.Name.Local)
			if err := p.start(t); err != nil {
				return nil, err
			}
		case xml.EndElement:
			if len(p.stack) == 0 || p.stack[len(p.stack)-1] != t.Name.Local {
				return nil, ErrNotSet
			}
			p.end()
			p.stack = p.stack[:len(p.stack)-1]
		case xml.Directive:
			// a DTD has no place in a set
			return nil, ErrNotSet
		}
	}
	if !root || len(p.stack) != 0 {
		return nil, ErrNotSet
	}
	sort.SliceStable(p.set.Marks, func(i, j int) bool { return p.set.Marks[i].Beat < p.set.Marks[j].Beat })
	return &p.set, nil
}

func attr(t xml.StartElement, name string) string {
	for _, a := range t.Attr {
		if a.Name.Local == name {
			if len(a.Value) > maxText {
				return strings.ToValidUTF8(a.Value[:maxText], "")
			}
			return a.Value
		}
	}
	return ""
}

func num(s string) (float64, bool) {
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0, false
	}
	return math.Max(-maxBeats, math.Min(maxBeats, v)), true
}

func (p *parser) header(t xml.StartElement) {
	p.set.Creator = attr(t, "Creator")
	// MinorVersion is "11.0_433", "9.7_327"; the Creator says it too.
	for _, s := range []string{strings.TrimPrefix(p.set.Creator, "Ableton Live "), attr(t, "MinorVersion")} {
		head, _, _ := strings.Cut(s, ".")
		if n, err := strconv.Atoi(strings.TrimSpace(head)); err == nil && n >= 8 && n < 30 {
			p.set.Live = n
			return
		}
	}
}

// parent is the n-th element above the current one (1 = its parent).
func (p *parser) parent(n int) string {
	i := len(p.stack) - 1 - n
	if i < 0 {
		return ""
	}
	return p.stack[i]
}

func (p *parser) inside(name string) bool {
	for _, s := range p.stack {
		if s == name {
			return true
		}
	}
	return false
}

var kinds = map[string]string{"AudioTrack": KindAudio, "MidiTrack": KindMIDI, "GroupTrack": KindGroup, "ReturnTrack": KindReturn}

func (p *parser) start(t xml.StartElement) error {
	name := t.Name.Local
	value := attr(t, "Value")
	depth := len(p.stack)

	if k, ok := kinds[name]; ok && p.parent(1) == "Tracks" && p.track == nil {
		if len(p.set.Tracks) >= MaxTracks {
			return ErrTooBig
		}
		id, _ := strconv.Atoi(attr(t, "Id"))
		p.track = &Track{ID: id, Kind: k, Color: -1, Group: -1, Clips: []Clip{}, Session: []Clip{}}
		p.trackAt, p.slot = depth, 0
		return nil
	}

	if name == "Locator" && p.parent(1) == "Locators" {
		if len(p.set.Marks) >= MaxLocators {
			return ErrTooBig
		}
		p.locator = &Locator{}
		return nil
	}
	if p.locator != nil {
		switch name {
		case "Time":
			p.locator.Beat, _ = num(value)
		case "Name":
			p.locator.Name = value
		}
		return nil
	}

	// tempo and signature live on the master track (Live 12: MainTrack)
	if p.inside("MasterTrack") || p.inside("MainTrack") {
		if name == "Manual" && p.parent(1) == "Tempo" && !p.haveTempo {
			if v, ok := num(value); ok && v >= 20 && v <= 999 {
				p.set.Tempo, p.haveTempo = v, true
			}
		}
		if name == "Manual" && p.parent(1) == "TimeSignature" {
			// 99 * log2(denominator) + numerator - 1
			if v, ok := num(value); ok && v >= 0 && v < 500 {
				p.set.SigNum = int(v)%99 + 1
			}
		}
		return nil
	}

	if p.track == nil {
		return nil
	}
	tr := p.track
	if p.clip == nil {
		switch {
		case name == "ClipSlot" && p.parent(1) == "ClipSlotList":
			p.slot++
		case (name == "AudioClip" || name == "MidiClip") && !p.inside("FreezeSequencer"):
			if p.clips >= MaxClips {
				return ErrTooBig
			}
			p.clips++
			c := Clip{Color: -1, Slot: -1}
			if p.inside("ClipSlotList") {
				c.Slot = max(0, p.slot-1)
			} else if v, ok := num(attr(t, "Time")); ok {
				c.Start = v
			}
			p.clip, p.clipAt, p.marks = &c, depth, nil
		case depth == p.trackAt+2 && p.parent(1) == "Name" && name == "UserName" && value != "":
			tr.Name = value
		case depth == p.trackAt+2 && p.parent(1) == "Name" && name == "EffectiveName" && tr.Name == "":
			tr.Name = value
		case depth == p.trackAt+1 && (name == "Color" || name == "ColorIndex"):
			if v, ok := num(value); ok {
				tr.Color = int(v)
			}
		case depth == p.trackAt+1 && name == "TrackGroupId":
			if v, ok := num(value); ok {
				tr.Group = int(v)
			}
		case name == "Manual" && p.parent(1) == "Speaker" && p.parent(2) == "Mixer":
			tr.Muted = value == "false"
		}
		return nil
	}

	c := p.clip
	at := depth - p.clipAt
	f := func(into *float64) {
		if v, ok := num(value); ok {
			*into = v
		}
	}
	switch {
	case at == 1 && name == "CurrentStart":
		f(&c.Start)
	case at == 1 && name == "CurrentEnd":
		f(&c.End)
	case at == 1 && name == "Name":
		c.Name = value
	case at == 1 && (name == "Color" || name == "ColorIndex"):
		if v, ok := num(value); ok {
			c.Color = int(v)
		}
	case at == 1 && name == "Disabled":
		c.Disabled = value == "true"
	case at == 1 && name == "IsWarped":
		c.Warped = value == "true"
	case at == 2 && p.parent(1) == "Loop":
		switch name {
		case "LoopOn":
			c.LoopOn = value == "true"
		case "LoopStart":
			f(&c.LoopStart)
		case "LoopEnd":
			f(&c.LoopEnd)
		case "StartRelative":
			f(&c.StartRelative)
		}
	case name == "WarpMarker" && len(p.marks) < maxWarpMarks:
		sec, ok1 := num(attr(t, "SecTime"))
		beat, ok2 := num(attr(t, "BeatTime"))
		if ok1 && ok2 {
			p.marks = append(p.marks, [2]float64{sec, beat})
		}
	case p.inside("SampleRef") && p.parent(1) == "FileRef" && !p.inside("SourceContext"):
		// Live 11+ writes Path and RelativePath; Live 9 and 10 write Name.
		if (name == "Name" || name == "Path") && value != "" {
			c.File = base(value)
		}
		if name == "RelativePath" && value != "" && c.File == "" {
			c.File = base(value)
		}
	}
	return nil
}

func base(s string) string {
	if i := strings.LastIndexAny(s, `/\:`); i >= 0 {
		return s[i+1:]
	}
	return s
}

func (p *parser) end() {
	depth := len(p.stack)
	name := p.stack[depth-1]
	if p.locator != nil && name == "Locator" {
		p.set.Marks = append(p.set.Marks, *p.locator)
		p.locator = nil
		return
	}
	if p.clip != nil && depth == p.clipAt {
		c := *p.clip
		p.clip = nil
		if n := len(p.marks); n >= 2 {
			a, z := p.marks[0], p.marks[n-1]
			if z[0]-a[0] > 1e-3 && z[1] > a[1] {
				if bpm := 60 * (z[1] - a[1]) / (z[0] - a[0]); bpm >= 20 && bpm <= 999 {
					c.SampleBPM = math.Round(bpm*100) / 100
				}
			}
		}
		if p.track == nil {
			return
		}
		if c.Slot >= 0 {
			p.track.Session = append(p.track.Session, c)
		} else if c.End > c.Start && c.Start >= 0 {
			p.track.Clips = append(p.track.Clips, c)
		}
		return
	}
	if p.track != nil && depth == p.trackAt {
		sort.SliceStable(p.track.Clips, func(i, j int) bool { return p.track.Clips[i].Start < p.track.Clips[j].Start })
		p.set.Tracks = append(p.set.Tracks, *p.track)
		p.track = nil
	}
}
