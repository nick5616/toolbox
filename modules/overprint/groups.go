package overprint

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"math"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/tracks"
)

// Inks by ID, in the order groups take them.
var Inks = []string{"pink", "teal", "blue", "red", "sun", "green", "orange", "violet"}

// MaxGroups is how many songs fit on a sheet's worth of inks.
const MaxGroups = 8

func newID(prefix string) string {
	var b [6]byte
	_, _ = rand.Read(b[:])
	return prefix + hex.EncodeToString(b[:])
}

func baseStem(path string) string {
	b := filepath.Base(path)
	return strings.TrimSuffix(b, filepath.Ext(b))
}

var stemParen = regexp.MustCompile(`(?i)[ _.\-]*[\[(](lead vocals?|backing vocals?|vocals?|drums|bass|other|instrumental|guitar|piano|no vocals|no reverb|reverb|karaoke)[\])]`)
var stemSuffix = regexp.MustCompile(`(?i)[ _\-.]+(lead[ _\-]?vocals?|backing[ _\-]?vocals?|vocals?|acapella|drums|bass|other|instrumental|inst|guitar|piano)$`)
var stemBare = regexp.MustCompile(`(?i)^(lead[ _\-]?vocals?|backing[ _\-]?vocals?|vocals?|acapella|drums|bass|other|instrumental|inst|guitar|piano)$`)
var modelTag = regexp.MustCompile(`(?i)[ _\-]+(htdemucs(_ft|_6s)?|uvr[\w\-]*|mel_band_roformer[\w\-]*)$`)

// SongName splits a file name into the song's title and the part's words ("" =
// a whole song). A bare "vocals.wav" takes its folder's name as the title.
func SongName(path string) (title, part string) {
	name := modelTag.ReplaceAllString(baseStem(path), "")
	if m := stemParen.FindStringSubmatch(name); m != nil {
		part = m[1]
		name = stemParen.ReplaceAllString(name, "")
	} else if stemBare.MatchString(name) {
		part, name = name, ""
	} else if m := stemSuffix.FindStringSubmatch(name); m != nil {
		part = m[1]
		name = stemSuffix.ReplaceAllString(name, "")
	}
	name = strings.Trim(modelTag.ReplaceAllString(name, ""), " -_.")
	if name == "" {
		dir := filepath.Base(filepath.Dir(path))
		if dir == "." || dir == string(filepath.Separator) {
			dir = "Untitled"
		}
		name = dir
	}
	return name, part
}

// GuessRole reads a role from a file name; a name without a part word is a
// whole song, whatever words its title has.
func GuessRole(path string) arrange.Role {
	_, part := SongName(path)
	switch p := strings.ToLower(strings.Join(strings.FieldsFunc(part, func(r rune) bool { return r == ' ' || r == '_' || r == '-' }), " ")); p {
	case "":
		return arrange.RoleFullMix
	case "karaoke", "no vocals", "inst":
		return arrange.RoleInstrumental
	case "no reverb":
		return arrange.RoleLeadVocal
	case "reverb":
		return arrange.RoleFX
	default:
		if r := tracks.GuessRole(p + ".wav"); r != "" {
			return r
		}
		return arrange.RoleMusic
	}
}

// Origin returns the file a stem was split from, when Toolbox made it ("" =
// unknown).
type Origin func(path string) string

type lineageStore interface {
	OutputByPath(ctx context.Context, path string) (core.Output, bool, error)
}

func (m *Module) origin(ctx context.Context) Origin {
	outs, ok := m.cfg.Outputs.(lineageStore)
	return func(path string) string {
		if !ok || m.cfg.Lineage == nil {
			return ""
		}
		o, found, err := outs.OutputByPath(ctx, path)
		if err != nil || !found || o.ModuleID != "stems" {
			return ""
		}
		in, err := m.cfg.Lineage.OutputInputs(ctx, o.ID)
		if err != nil || len(in) != 1 {
			return ""
		}
		return in[0]
	}
}

func songKey(path string, origin Origin) []string {
	title, part := SongName(path)
	keys := []string{"title:" + strings.ToLower(title)}
	if o := origin(path); o != "" {
		t, _ := SongName(o)
		keys = []string{"from:" + o, "title:" + strings.ToLower(t)}
	} else if part == "" {
		keys = append(keys, "from:"+path)
	}
	return keys
}

// AddFiles puts files into song groups: by what Toolbox split them from, then
// by name. It returns the document, the groups that changed and plain notes.
func AddFiles(doc Document, paths []string, origin Origin) (Document, []string, []string) {
	doc.Groups = slices.Clone(doc.Groups)
	have := map[string]bool{}
	index := map[string]int{}
	for i, g := range doc.Groups {
		doc.Groups[i].Tracks = slices.Clone(g.Tracks)
		for _, t := range g.Tracks {
			have[t.Path] = true
			for _, k := range songKey(t.Path, origin) {
				index[k] = i
			}
		}
	}
	changed, notes := []string{}, []string{}
	sorted := slices.Clone(paths)
	// Originals first, so their stems can find them.
	slices.SortStableFunc(sorted, func(a, b string) int {
		_, x := SongName(a)
		_, y := SongName(b)
		if (x == "") != (y == "") {
			if x == "" {
				return -1
			}
			return 1
		}
		return strings.Compare(a, b)
	})
	for _, path := range sorted {
		if have[path] || path == "" {
			continue
		}
		have[path] = true
		keys := songKey(path, origin)
		gi := -1
		for _, k := range keys {
			if i, ok := index[k]; ok {
				gi = i
				break
			}
		}
		if gi < 0 {
			if len(doc.Groups) >= MaxGroups {
				notes = append(notes, "Eight songs is a full sheet. "+filepath.Base(path)+" wasn't added.")
				continue
			}
			title, _ := SongName(path)
			doc.Groups = append(doc.Groups, SongGroup{ID: newID("g"), Name: title, Ink: nextInk(doc), Tracks: []Track{}})
			gi = len(doc.Groups) - 1
		}
		for _, k := range keys {
			index[k] = gi
		}
		g := &doc.Groups[gi]
		g.Tracks = append(g.Tracks, Track{ID: newID("t"), Path: path, Role: GuessRole(path)})
		if !slices.Contains(changed, g.ID) {
			changed = append(changed, g.ID)
		}
	}
	return doc, changed, notes
}

func nextInk(doc Document) string {
	for _, ink := range Inks {
		if !slices.ContainsFunc(doc.Groups, func(g SongGroup) bool { return g.Ink == ink }) {
			return ink
		}
	}
	return Inks[len(doc.Groups)%len(Inks)]
}

// VocalsOnly reports whether a group has singing and nothing to keep time by.
func VocalsOnly(g SongGroup) bool {
	if len(g.Tracks) == 0 {
		return false
	}
	for _, t := range g.Tracks {
		if !isVoice(t.Role) {
			return false
		}
	}
	return true
}

// gridRank says whose grid and key a group trusts (lower is better).
func gridRank(r arrange.Role) int {
	switch r {
	case arrange.RoleDrums:
		return 0
	case arrange.RoleFullMix:
		return 1
	case arrange.RoleInstrumental:
		return 2
	case arrange.RoleMusic:
		return 3
	case arrange.RoleBass:
		return 4
	case arrange.RoleLeadVocal:
		return 6
	}
	return 5
}

// gridByHand in GridFrom marks a grid a person has set: listening leaves it.
const gridByHand = "hand"

// SyncGroups fills grids, keys and lengths from what has been heard. A grid a
// person set or confirmed is never touched. It returns the groups still unheard.
func SyncGroups(doc Document, look Lookup) (Document, []string) {
	doc.Groups = slices.Clone(doc.Groups)
	unheard := []string{}
	for i := range doc.Groups {
		g := &doc.Groups[i]
		ordered := slices.Clone(g.Tracks)
		slices.SortStableFunc(ordered, func(a, b Track) int { return gridRank(a.Role) - gridRank(b.Role) })
		var ref *arrange.Track
		var refOffset, longest float64
		key := ""
		all := true
		for _, t := range ordered {
			tr := look(t.Path)
			if tr == nil {
				all = false
				continue
			}
			longest = math.Max(longest, tr.DurationMs)
			if ref == nil && tr.Grid.BPM > 0 && !tr.Silent {
				ref, refOffset = tr, t.OffsetMs
			}
			if key == "" && t.Role != arrange.RoleDrums && !isVoice(t.Role) {
				key = tr.Key
			}
		}
		if key == "" {
			for _, t := range ordered {
				if tr := look(t.Path); tr != nil && t.Role != arrange.RoleDrums && tr.Key != "" {
					key = tr.Key
					break
				}
			}
		}
		if !all {
			unheard = append(unheard, g.ID)
		}
		if ref == nil {
			continue
		}
		g.Key = key
		if !g.Grid.Confirmed && g.GridFrom != gridByHand {
			grid := ref.Grid
			grid.FirstMs -= refOffset
			g.Grid = grid
		}
		g.HitsOnly = g.Grid.Problem == "not-4-4" || g.Grid.Problem == "drifts" || g.Grid.Problem == "no-beat"
		g.Bars = lengthBars(g.Grid, longest)
	}
	return doc, unheard
}

// GuessSound reads what a loose sound is from its name and length.
func GuessSound(path string, tr *arrange.Track) Sound {
	s := Sound{ID: newID("s"), Path: path, Use: "can", Kind: "texture"}
	name := strings.ToLower(baseStem(path))
	for _, k := range []string{"kick", "snare", "clap", "hat"} {
		if strings.Contains(name, k) {
			s.Kind, s.Hit = "one-shot", k
			break
		}
	}
	switch {
	case strings.Contains(name, "riser") || strings.Contains(name, "sweep"):
		s.Kind, s.Hit = "riser", ""
	case strings.Contains(name, "tag") || strings.Contains(name, "shout") || strings.Contains(name, "vox"):
		s.Kind, s.Hit = "vocal-tag", ""
	case s.Hit == "" && tr != nil && tr.DurationMs < 2500:
		s.Kind, s.Hit = "one-shot", "perc"
	case s.Hit == "" && tr != nil && tr.Grid.BPM > 0 && tr.Grid.Confirmed:
		s.Kind = "loop"
	}
	if tr != nil {
		s.Key = tr.Key
		if s.Kind == "loop" {
			s.Grid, s.Bars = tr.Grid, lengthBars(tr.Grid, tr.DurationMs)
		}
	}
	return s
}
