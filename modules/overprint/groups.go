package overprint

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"math"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"toolbox/core"
	"toolbox/core/arrange"
	"toolbox/core/arrange/names"
	"toolbox/core/arrange/tracks"
)

// Inks by ID, in the order groups take them.
// The first eight are the spot inks; after them their deep and then their pale
// shades, so any number of songs stay apart.
var Inks = shades("pink", "teal", "blue", "red", "sun", "green", "orange", "violet")

func shades(base ...string) []string {
	out := slices.Clone(base)
	for _, s := range []string{"-deep", "-pale"} {
		for _, b := range base {
			out = append(out, b+s)
		}
	}
	return out
}

func newID(prefix string) string {
	var b [6]byte
	_, _ = rand.Read(b[:])
	return prefix + hex.EncodeToString(b[:])
}

func baseStem(path string) string {
	b := filepath.Base(path)
	return strings.TrimSuffix(b, filepath.Ext(b))
}

// SongName is a file's song title and the part's words ("" = a whole song).
func SongName(path string) (title, part string) {
	n := names.Split(path)
	return n.Title, n.Part
}

var stemBare = regexp.MustCompile(`(?i)^(lead[ _\-]?vocals?|backing[ _\-]?vocals?|vocals?|acapella|drums|bass|other|instrumental|inst|guitar|piano)$`)

// GuessRole reads a role from a file name; a name without a part word is a
// whole song, whatever words its title has.
func GuessRole(path string) arrange.Role {
	_, part := SongName(path)
	switch p := strings.ToLower(strings.Join(strings.FieldsFunc(part, func(r rune) bool { return r == ' ' || r == '_' || r == '-' }), " ")); p {
	case "":
		return arrange.RoleFullMix
	case "karaoke", "no vocals", "instrumental":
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
	// A multitrack export is one song, whatever its files are called.
	var fresh []string
	for _, p := range paths {
		if !have[p] {
			fresh = append(fresh, p)
		}
	}
	for _, s := range sessions(fresh, origin) {
		gi, ok := index["title:"+strings.ToLower(s.title)]
		if !ok {
			doc.Groups = append(doc.Groups, SongGroup{ID: newID("g"), Name: freeName(doc, s.title), Ink: nextInk(doc), Tracks: []Track{}})
			gi = len(doc.Groups) - 1
			index["title:"+strings.ToLower(s.title)] = gi
		}
		g := &doc.Groups[gi]
		for _, p := range s.paths {
			have[p] = true
			g.Tracks = append(g.Tracks, Track{ID: newID("t"), Path: p, Role: s.roles[p]})
		}
		if !slices.Contains(changed, g.ID) {
			changed = append(changed, g.ID)
		}
	}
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
		role := GuessRole(path)
		gi := -1
		for _, k := range keys {
			// Two songs can share a name: a second whole mix or drum stem from
			// another folder is somebody else's.
			if i, ok := index[k]; ok && !taken(doc.Groups[i], path, role) {
				gi = i
				break
			}
		}
		if gi < 0 {
			title, _ := SongName(path)
			doc.Groups = append(doc.Groups, SongGroup{ID: newID("g"), Name: freeName(doc, title), Ink: nextInk(doc), Tracks: []Track{}})
			gi = len(doc.Groups) - 1
		}
		for _, k := range keys {
			index[k] = gi
		}
		g := &doc.Groups[gi]
		g.Tracks = append(g.Tracks, Track{ID: newID("t"), Path: path, Role: role})
		if !slices.Contains(changed, g.ID) {
			changed = append(changed, g.ID)
		}
	}
	return doc, changed, notes
}

// taken reports whether a song already has its part of that kind from another
// folder. Backing vocals and music may come in several.
func taken(g SongGroup, path string, role arrange.Role) bool {
	// A bare "bass.wav" is named by its folder: two folders called the same are
	// two songs.
	several := role == arrange.RoleBackingVocal || role == arrange.RoleMusic
	bare := stemBare.MatchString(baseStem(path))
	return slices.ContainsFunc(g.Tracks, func(t Track) bool {
		if filepath.Dir(t.Path) == filepath.Dir(path) {
			return false
		}
		// two folders of stems are two songs, whatever they are called
		if names.IsFolder(filepath.Dir(t.Path)) && names.IsFolder(filepath.Dir(path)) {
			return true
		}
		return (t.Role == role && !several) || (bare && stemBare.MatchString(baseStem(t.Path)))
	})
}

// freeName tells songs of one name apart.
func freeName(doc Document, title string) string {
	name := title
	for n := 2; slices.ContainsFunc(doc.Groups, func(g SongGroup) bool { return strings.EqualFold(g.Name, name) }); n++ {
		name = fmt.Sprintf("%s (%d)", title, n)
	}
	return name
}

// fits is how long a song's name may be inside a print's title.
const fits = 18

// nickname is a song's name cut down to fit a print's title: the artist goes
// first, then the middle, so that names which differ at either end still do.
func nickname(name string) string {
	if _, song, ok := strings.Cut(name, " – "); ok && strings.TrimSpace(song) != "" {
		name = strings.TrimSpace(song)
	}
	r := []rune(name)
	if len(r) <= fits {
		return name
	}
	words := strings.Fields(name)
	if len(words) > 2 {
		first, last := words[0], words[len(words)-1]
		if utf8.RuneCountInString(first)+utf8.RuneCountInString(last) <= fits+1 {
			return first + "…" + last
		}
	}
	return strings.TrimSpace(string(r[:fits/2])) + "…" + strings.TrimSpace(string(r[len(r)-fits/2+1:]))
}

// nicknames are every song's on the sheet, by group. Long names that all
// start with the same words lose them: those words tell nothing apart.
func nicknames(doc Document) map[string]string {
	var shared []string
	long := 0
	for _, g := range doc.Groups {
		if utf8.RuneCountInString(g.Name) <= fits {
			continue
		}
		words := strings.Fields(g.Name)
		if long++; long == 1 {
			shared = words
			continue
		}
		n := 0
		for n < len(shared) && n < len(words) && strings.EqualFold(shared[n], words[n]) {
			n++
		}
		shared = shared[:n]
	}
	out := map[string]string{}
	for _, g := range doc.Groups {
		name := g.Name
		if words := strings.Fields(name); long > 1 && len(shared) > 1 && utf8.RuneCountInString(name) > fits && len(words) > len(shared) {
			name = strings.Join(words[len(shared):], " ")
		}
		out[g.ID] = nickname(name)
	}
	return out
}

// shortened swaps every song's full name in a title for its nickname.
func shortened(doc Document, title string) string {
	nick := nicknames(doc)
	groups := slices.Clone(doc.Groups)
	slices.SortStableFunc(groups, func(a, b SongGroup) int { return len(b.Name) - len(a.Name) })
	var pairs []string
	for _, g := range groups {
		if g.Name != "" {
			pairs = append(pairs, g.Name, nick[g.ID])
		}
	}
	return strings.NewReplacer(pairs...).Replace(title)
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
