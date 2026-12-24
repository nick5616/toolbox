package horizon

import (
	"encoding/json"
	"math"
	"os"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/names"
	"toolbox/core/arrange/tracks"
)

// A jam arrives as a piece that already plays: its sounds as parts, named by
// song and part, and what was played as the first path. modules/jam/horizon.go
// writes the file.

// JamPiece is a jam as a new piece.
type JamPiece struct {
	Name string   `json:"name"`
	Doc  Document `json:"doc"`
	// Note says what couldn't come along ("" = everything did).
	Note string `json:"note"`
}

type jamFile struct {
	Kind     string           `json:"kind"`
	Name     string           `json:"name"`
	TempoBPM float64          `json:"tempoBpm"`
	Sources  []arrange.Source `json:"sources"`
	Blocks   []arrange.Block  `json:"blocks"`
	Left     []string         `json:"left"`
}

// roleFor reads a stem's part from its file name.
func roleFor(path string, fallback arrange.Role) arrange.Role {
	switch strings.ToLower(names.Split(path).Part) {
	case "vocals", "lead vocals":
		return arrange.RoleLeadVocal
	case "backing vocals":
		return arrange.RoleBackingVocal
	case "drums":
		return arrange.RoleDrums
	case "bass":
		return arrange.RoleBass
	case "other", "instrumental", "guitar", "piano", "no vocals":
		return arrange.RoleMusic
	}
	if r := tracks.GuessRole(path); r != "" {
		return r
	}
	if fallback != "" {
		return fallback
	}
	return arrange.RoleMusic
}

// SongName is a part as a person says it: "Misery business · Drums".
func SongName(path string) string {
	n := names.Split(path)
	title := n.Title
	if _, after, ok := strings.Cut(title, " – "); ok {
		title = after
	}
	if n.Part == "" {
		return title
	}
	return title + " · " + n.Part
}

var jamPigments = map[arrange.Role]int{arrange.RoleLeadVocal: 4, arrange.RoleBackingVocal: 6, arrange.RoleDrums: 5, arrange.RoleBass: 2, arrange.RoleMusic: 1}

// FromJam reads a jam's path file as a new piece. Nothing is saved.
func (s *Service) FromJam(path string) (JamPiece, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return JamPiece{}, core.ValidationError("Couldn't open that jam", nil)
	}
	var f jamFile
	if json.Unmarshal(raw, &f) != nil || f.Kind != "toolbox.jam.path" || len(f.Blocks) == 0 || f.TempoBPM <= 0 {
		return JamPiece{}, core.ValidationError("That file isn't a jam Horizon can open", nil)
	}
	return jamPiece(f), nil
}

func jamPiece(f jamFile) JamPiece {
	d := NewDocument()
	d.TempoBPM = math.Round(f.TempoBPM*100) / 100
	// One grid for a song's stems: the drums' when there are any.
	grids := map[string]arrange.Grid{}
	for _, src := range f.Sources {
		song := names.Split(src.Path)
		if song.Part == "" {
			continue
		}
		if _, have := grids[song.Title]; !have || roleFor(src.Path, "") == arrange.RoleDrums {
			grids[song.Title] = src.Grid
		}
	}
	taken := map[int]bool{}
	for _, src := range f.Sources {
		if !slices.ContainsFunc(f.Blocks, func(b arrange.Block) bool { return b.Source == src.ID }) {
			continue
		}
		role := roleFor(src.Path, "")
		if g, ok := grids[names.Split(src.Path).Title]; ok && names.Split(src.Path).Part != "" {
			src.Grid = g
		}
		color := jamPigments[role]
		for i := 0; taken[color] && i < 8; i++ {
			color = i
		}
		taken[color] = true
		d.Parts = append(d.Parts, Part{ID: src.ID, Path: src.Path, Name: SongName(src.Path), Role: role, Bars: src.Bars, Grid: src.Grid, Friends: []string{}, Color: color})
	}
	// Stems of one song work together as they are.
	for i := range d.Parts {
		for j := range d.Parts {
			if i != j && names.Split(d.Parts[i].Path).Title == names.Split(d.Parts[j].Path).Title {
				d.Parts[i].Friends = append(d.Parts[i].Friends, d.Parts[j].ID)
			}
		}
	}
	end := 0.0
	for _, b := range f.Blocks {
		if b.Gain == nil {
			b.Gain = []arrange.CurvePoint{}
		}
		b.Bloom, b.Effects, b.OnPurpose, b.Seed = []arrange.CurvePoint{}, []arrange.EffectUse{}, []arrange.Promise{}, 1
		d.Paths[0].Blocks = append(d.Paths[0].Blocks, b)
		end = math.Max(end, b.Bar+b.Bars)
	}
	d.Paths[0].Kind, d.Paths[0].Bars, d.Paths[0].Reason = "jam", end, "Your jam, as you played it"
	d.Horizon = flat(end)
	out := JamPiece{Name: f.Name, Doc: d}
	if len(f.Left) > 0 {
		out.Note = "Not carried over: " + strings.Join(f.Left, ", ") + "."
	}
	return out
}

func flat(bars float64) []arrange.Point {
	return []arrange.Point{{Bar: 0, Height: 0.8, Density: 0.5}, {Bar: bars, Height: 0.8, Density: 0.5}}
}
