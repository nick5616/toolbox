// Package crossings finds where two neighbouring stretches of a song don't
// belong together and offers ways across, made only from the song's own sounds
// (SPEC "Crossings"). Where nothing fits it describes the sound that would.
package crossings

import (
	"fmt"
	"math"
	"slices"
	"sort"
	"strings"

	"toolbox/core/arrange"
	"toolbox/core/arrange/floor"
	"toolbox/core/arrange/tracks"
)

// Kinds of way across.
const (
	Bridge = "bridge"
	River  = "river"
	Fog    = "fog"
	Gait   = "gait"
	Cliff  = "cliff"
)

// Part is a sound of the piece and what it sounds like.
type Part struct {
	ID   string
	Name string
	Role arrange.Role
	Bars float64
	Key  string
	// Track is its analysis (nil = not listened to).
	Track *arrange.Track
}

// Input is the song.
type Input struct {
	Parts  []Part
	Blocks []arrange.Block
	Bars   float64
	Key    string
	Check  *floor.Checker
	Seed   int64
}

// Way is one way across: the song as it would be.
type Way struct {
	Kind   string          `json:"kind"`
	Name   string          `json:"name"`
	Line   string          `json:"line"` // what it does, with names
	Blocks []arrange.Block `json:"blocks"`
}

// Join is a place two neighbours meet badly.
type Join struct {
	Bar float64 `json:"bar"`
	// Why says what doesn't belong.
	Why   []string `json:"why"`
	Rough float64  `json:"rough"` // 0..1
	Ways  []Way    `json:"ways"`
	// Empty is set when no way fits: the note for an empty plot.
	Empty *Want `json:"empty"`
}

// Want describes the sound that would live in an empty plot.
type Want struct {
	Bar  float64      `json:"bar"`
	Bars float64      `json:"bars"`
	Key  string       `json:"key"`
	Role arrange.Role `json:"role"`
	Note string       `json:"note"`
}

// Rough is how mismatched two neighbours must be before a way is offered.
const Rough = 0.34

const eps = 1e-6

type side struct {
	parts      map[string]bool
	key        string
	density    float64 // hits per bar
	bright     float64
	noise      float64
	weight     float64
	low        bool
	speed      float64
	pitchClass [12]float64
}

func heard(b *arrange.Block) bool { return !b.Muted && b.GainDB > -60 && b.Bars > eps }

func (in *Input) part(id string) *Part {
	for i := range in.Parts {
		if in.Parts[i].ID == id {
			return &in.Parts[i]
		}
	}
	return nil
}

func mean(v []float32) float64 {
	if len(v) == 0 {
		return 0.5
	}
	s := 0.0
	for _, x := range v {
		s += float64(x)
	}
	return s / float64(len(v))
}

func (in *Input) side(from, to float64) side {
	s := side{parts: map[string]bool{}, speed: 1}
	keys := map[string]float64{}
	total := 0.0
	for i := range in.Blocks {
		b := &in.Blocks[i]
		over := math.Min(to, b.Bar+b.Bars) - math.Max(from, b.Bar)
		p := in.part(b.Source)
		if p == nil || !heard(b) || over <= eps {
			continue
		}
		s.parts[p.ID] = true
		share := over / (to - from)
		soft := 1.0
		switch {
		case b.Stage == arrange.StageSeed || b.Stage == arrange.StageSprout:
			soft = 0.15
		case b.Stage != "":
			soft = 0.45
		case len(b.Bloom) > 0:
			soft = math.Max(0.1, math.Min(1.2, b.Bloom[0].V/3))
		}
		w := share * soft * math.Pow(10, b.GainDB/40)
		s.weight += w
		if p.Role == arrange.RoleBass || p.Role == arrange.RoleDrums {
			s.low = true
		}
		if p.Role == arrange.RoleDrums && b.Speed > 0 {
			s.speed = b.Speed
		}
		if p.Key != "" && p.Role != arrange.RoleDrums {
			keys[tracks.Transpose(p.Key, b.Shift)] += w
		}
		if t := p.Track; t != nil {
			bars := math.Max(1, float64(len(t.Energy)))
			s.density += soft * share * float64(len(t.HitsMs)) / bars
			s.bright += w * mean(t.Body.Brightness)
			s.noise += w * mean(t.Body.Noise)
			total += w
			if p.Role != arrange.RoleDrums {
				for _, row := range t.Chroma {
					for pc, v := range row {
						if pc < 12 {
							s.pitchClass[((pc+int(math.Round(b.Shift)))%12+12)%12] += w * float64(v) / float64(len(t.Chroma))
						}
					}
				}
			}
		}
	}
	if total > 0 {
		s.bright, s.noise = s.bright/total, s.noise/total
	}
	best := 0.0
	for k, v := range keys {
		if v > best || (v == best && k < s.key) {
			best, s.key = v, k
		}
	}
	return s
}

// scale is a key's home pitch class in its relative major.
func scale(key string) (int, bool) {
	root, mode, _ := strings.Cut(key, " ")
	pc, ok := tracks.PitchClass(root)
	if !ok {
		return 0, false
	}
	if strings.HasPrefix(mode, "min") {
		pc = (pc + 3) % 12
	}
	return pc, true
}

// keysApart is 0 for the same notes, up to 1 for keys a tritone apart on the
// circle of fifths.
func keysApart(a, b string) float64 {
	x, ok1 := scale(a)
	y, ok2 := scale(b)
	if !ok1 || !ok2 {
		return 0
	}
	steps := ((y-x)*7%12 + 12) % 12
	if steps > 6 {
		steps = 12 - steps
	}
	return float64(steps) / 6
}

// mismatch measures two neighbours and says what's wrong.
func mismatch(a, z side) (float64, []string) {
	if len(a.parts) == 0 || len(z.parts) == 0 {
		return 0, nil
	}
	shared, all := 0, len(a.parts)
	for id := range z.parts {
		if a.parts[id] {
			shared++
		} else {
			all++
		}
	}
	strangers := 1 - float64(shared)/float64(all)
	// someone joining or stepping out while the rest carry on is arranging, not a clash
	carried := shared == len(a.parts) || shared == len(z.parts)
	var why []string
	score := 0.0
	if k := keysApart(a.key, z.key); k > 0.2 {
		score += 0.3 + 0.4*k
		why = append(why, fmt.Sprintf("%s runs into %s", a.key, z.key))
	}
	hi, lo := math.Max(a.density, z.density), math.Min(a.density, z.density)
	if a.speed != z.speed || (!carried && lo > 0.5 && hi/lo >= 1.8) {
		score += 0.3
		why = append(why, "the walking pace changes")
	}
	w := math.Abs(a.weight-z.weight) / math.Max(0.5, math.Max(a.weight, z.weight))
	if w > 0.4 && !carried {
		score += 0.55 * w * (0.4 + 0.6*strangers)
		if z.weight > a.weight {
			why = append(why, "it gets much fuller at once")
		} else {
			why = append(why, "the floor drops away")
		}
	}
	if t := math.Abs(a.bright-z.bright) + math.Abs(a.noise-z.noise); t > 0.25 && !carried {
		score += 0.5 * t * strangers
		why = append(why, "the textures don't match")
	}
	if strangers > 0.7 {
		score += 0.25
		why = append(why, "nobody stays on")
	}
	return math.Min(1, score), why
}

// Joins finds where the song changes and the neighbours don't belong together,
// roughest first. With at >= 0 it looks only there, however smooth it is.
func Joins(in Input, at float64) []Join {
	var bars []float64
	if at >= 0 {
		bars = []float64{math.Max(1, math.Min(math.Round(at), in.Bars-1))}
	} else {
		seen := map[float64]bool{}
		for _, b := range in.Blocks {
			for _, x := range []float64{b.Bar, b.Bar + b.Bars} {
				if x = math.Round(x); x >= 4 && x <= in.Bars-4 && !seen[x] {
					seen[x], bars = true, append(bars, x)
				}
			}
		}
		sort.Float64s(bars)
	}
	var out []Join
	for _, bar := range bars {
		a, z := in.side(math.Max(0, bar-4), bar), in.side(bar, math.Min(in.Bars, bar+4))
		rough, why := mismatch(a, z)
		if at < 0 && rough < Rough {
			continue
		}
		if why == nil {
			why = []string{}
		}
		j := Join{Bar: bar, Why: why, Rough: rough, Ways: in.ways(bar, a, z, at >= 0)}
		if len(j.Ways) == 0 {
			j.Empty = want(in, bar, a, z)
		}
		out = append(out, j)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Rough > out[j].Rough })
	// one crossing covers its neighbourhood
	var kept []Join
	for _, j := range out {
		if !slices.ContainsFunc(kept, func(k Join) bool { return math.Abs(k.Bar-j.Bar) < 8 }) {
			kept = append(kept, j)
		}
	}
	sort.SliceStable(kept, func(i, j int) bool { return kept[i].Bar < kept[j].Bar })
	return kept
}

func want(in Input, bar float64, a, z side) *Want {
	length := math.Min(4, math.Min(bar, in.Bars-bar)*2)
	length = math.Max(2, math.Floor(length))
	key := z.key
	if key == "" {
		key = in.Key
	}
	density := "steady"
	switch d := (a.weight + z.weight) / 2; {
	case d < 1.6:
		density = "sparse"
	case d > 3:
		density = "thick"
	}
	role := arrange.RoleTexture
	low := "nothing below 200 Hz"
	if !a.low && !z.low {
		role, low = arrange.RoleBass, "with some weight underneath"
	}
	way := "level"
	if z.weight > a.weight*1.2 {
		way = "rising"
	} else if a.weight > z.weight*1.2 {
		way = "falling"
	}
	words := []string{fmt.Sprintf("%g bars", length)}
	if key != "" {
		words = append(words, key)
	}
	words = append(words, density, low, way)
	return &Want{Bar: math.Max(0, bar-math.Floor(length/2)), Bars: length, Key: key, Role: role, Note: strings.Join(words, ", ") + "."}
}
